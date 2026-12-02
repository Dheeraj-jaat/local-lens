import { OllamaProvider } from '../../src/providers/ollama';

function fetchMock(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): typeof fetch {
  return ((input: URL | RequestInfo, init?: RequestInit) =>
    handler(String(input), init)) as typeof fetch;
}

describe('Ollama provider', () => {
  it('calls a browser-style fetch function without an illegal receiver', async () => {
    const receiverSensitive = function (this: unknown) {
      if (this !== undefined) throw new TypeError('Illegal invocation');
      return Promise.resolve(Response.json({ models: [] }));
    } as typeof fetch;
    const provider = new OllamaProvider('http://localhost:11434', false, receiverSensitive);

    await expect(provider.listModels()).resolves.toEqual([]);
  });

  it('lists installed models and reports health', async () => {
    const provider = new OllamaProvider(
      'http://localhost:11434',
      false,
      fetchMock(() =>
        Response.json({
          models: [{ name: 'gemma3:4b', size: 3_300_000_000, details: { parameter_size: '4.3B' } }],
        }),
      ),
    );
    await expect(provider.listModels()).resolves.toEqual([
      { name: 'gemma3:4b', size: 3_300_000_000, parameterSize: '4.3B' },
    ]);
    await expect(provider.testConnection()).resolves.toMatchObject({
      ok: true,
      message: 'Connected · 1 model',
    });
  });

  it('parses newline-delimited streaming output and tolerates a broken line', async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            '{"response":"hel","done":false}\nnot-json\n{"response":"lo","done":true}\n',
          ),
        );
        controller.close();
      },
    });
    const provider = new OllamaProvider(
      'http://localhost:11434',
      false,
      fetchMock(() => new Response(stream, { status: 200 })),
    );
    const events = [];
    for await (const event of provider.generate({
      model: 'test',
      prompt: 'x',
      system: 's',
      temperature: 0,
      stream: true,
    }))
      events.push(event);
    expect(events).toContainEqual({
      type: 'warning',
      message: 'Ignored one malformed streaming event.',
    });
    expect(events.at(-1)).toEqual({ type: 'complete', text: 'hello' });
  });

  it('supports non-streaming output and maps missing models', async () => {
    const good = new OllamaProvider(
      'http://localhost:11434',
      false,
      fetchMock(() => Response.json({ response: '{"ok":true}', done: true })),
    );
    const events = [];
    for await (const event of good.generate({
      model: 'test',
      prompt: 'x',
      system: 's',
      temperature: 0,
      stream: false,
    }))
      events.push(event);
    expect(events).toEqual([{ type: 'complete', text: '{"ok":true}' }]);
    const missing = new OllamaProvider(
      'http://localhost:11434',
      false,
      fetchMock(() => Response.json({ error: 'model not found' }, { status: 404 })),
    );
    await expect(missing.listModels()).rejects.toMatchObject({ code: 'model_missing' });
  });

  it('honors cancellation and timeouts', async () => {
    const never = fetchMock(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        }),
    );
    const provider = new OllamaProvider('http://localhost:11434', false, never);
    const controller = new AbortController();
    const promise = provider.listModels(controller.signal);
    controller.abort();
    await expect(promise).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('maps server errors, malformed JSON, and generation timeout', async () => {
    const failed = new OllamaProvider(
      'http://localhost:11434',
      false,
      fetchMock(() => Response.json({ error: 'engine failure' }, { status: 500 })),
    );
    await expect(failed.listModels()).rejects.toMatchObject({ code: 'provider_error' });

    const blocked = new OllamaProvider(
      'http://localhost:11434',
      false,
      fetchMock(() => new Response('', { status: 403, statusText: 'Forbidden' })),
    );
    await expect(blocked.listModels()).rejects.toMatchObject({ code: 'cors' });

    const malformed = new OllamaProvider(
      'http://localhost:11434',
      false,
      fetchMock(() => new Response('not json', { status: 200 })),
    );
    await expect(malformed.listModels()).rejects.toMatchObject({
      code: 'malformed_response',
    });

    const never = new OllamaProvider(
      'http://localhost:11434',
      false,
      fetchMock(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('Aborted', 'AbortError')),
            );
          }),
      ),
    );
    const collect = async () => {
      const iterator = never.generate({
        model: 'test',
        prompt: 'x',
        system: 's',
        temperature: 0,
        stream: true,
        timeoutMs: 1,
      });
      await iterator[Symbol.asyncIterator]().next();
    };
    await expect(collect()).rejects.toMatchObject({ code: 'timeout' });
  });

  it('rejects oversized discovery and generation responses', async () => {
    const oversizedTags = new OllamaProvider(
      'http://localhost:11434',
      false,
      fetchMock(
        () =>
          new Response('{"models":[]}', {
            headers: { 'content-length': '2000001' },
          }),
      ),
    );
    await expect(oversizedTags.listModels()).rejects.toMatchObject({
      code: 'malformed_response',
    });

    const hugeLine = JSON.stringify({ response: 'x'.repeat(500_100), done: true });
    const oversizedStream = new OllamaProvider(
      'http://localhost:11434',
      false,
      fetchMock(() => new Response(hugeLine, { status: 200 })),
    );
    const collect = async () => {
      const iterable = oversizedStream.generate({
        model: 'test',
        prompt: 'x',
        system: 's',
        temperature: 0,
        stream: true,
      });
      const iterator = iterable[Symbol.asyncIterator]();
      while (!(await iterator.next()).done) {
        // Drain the hostile stream.
      }
    };
    await expect(collect()).rejects.toMatchObject({ code: 'malformed_response' });
  });

  it('disables redirects and bounds model generation at the server', async () => {
    const requests: RequestInit[] = [];
    const provider = new OllamaProvider(
      'http://localhost:11434',
      false,
      fetchMock((_url, init) => {
        requests.push(init ?? {});
        return Response.json({ response: '{}', done: true });
      }),
    );
    const iterable = provider.generate({
      model: 'test',
      prompt: 'x',
      system: 's',
      temperature: 0,
      stream: false,
    });
    const iterator = iterable[Symbol.asyncIterator]();
    while (!(await iterator.next()).done) {
      // Drain the response.
    }
    expect(requests[0]?.redirect).toBe('error');
    const body = JSON.parse(String(requests[0]?.body));
    expect(body.options.num_ctx).toBe(4096);
    expect(body.options.num_predict).toBe(1024);
  });

  it('clamps caller-provided output limits', async () => {
    const requests: RequestInit[] = [];
    const provider = new OllamaProvider(
      'http://localhost:11434',
      false,
      fetchMock((_url, init) => {
        requests.push(init ?? {});
        return Response.json({ response: '{}', done: true });
      }),
    );
    const generated = provider.generate({
      model: 'test',
      prompt: 'x',
      system: 's',
      temperature: 0,
      stream: false,
      maxOutputTokens: 99_999,
    });
    const iterator = generated[Symbol.asyncIterator]();
    while (!(await iterator.next()).done) {
      // Drain the response.
    }
    expect(JSON.parse(String(requests[0]?.body)).options.num_predict).toBe(2048);
  });
});
