import { z } from 'zod';
import ipaddr from 'ipaddr.js';
import { LocalLensError } from '../shared/errors';
import type {
  ConnectionStatus,
  GenerationEvent,
  GenerationRequest,
  LocalLLMProvider,
  ModelInfo,
} from './types';

const modelSchema = z.object({
  name: z.string().min(1).max(200),
  size: z.number().nonnegative(),
  details: z.object({ parameter_size: z.string().optional() }).optional(),
});
const tagsSchema = z.object({ models: z.array(modelSchema).max(1_000) });
const generationSchema = z.object({
  response: z.string().max(500_000).default(''),
  done: z.boolean().default(false),
  error: z.string().max(10_000).optional(),
});

const MAX_ERROR_BYTES = 64_000;
const MAX_TAGS_BYTES = 2_000_000;
const MAX_GENERATION_BYTES = 1_000_000;
const DEFAULT_MAX_OUTPUT_TOKENS = 1_024;
const MAX_OUTPUT_TOKENS = 2_048;
const OLLAMA_CONTEXT_TOKENS = 4_096;

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes)
    throw new LocalLensError(
      'malformed_response',
      'Ollama returned an unexpectedly large response.',
    );
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw new LocalLensError(
          'malformed_response',
          'Ollama returned an unexpectedly large response.',
        );
      }
      text += decoder.decode(next.value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

async function readBoundedJson(response: Response, maxBytes: number): Promise<unknown> {
  return JSON.parse(await readBoundedText(response, maxBytes));
}

export function validateEndpoint(value: string, allowLan = false): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new LocalLensError('invalid_endpoint', 'Enter a valid Ollama URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new LocalLensError('invalid_endpoint', 'The Ollama endpoint must use HTTP or HTTPS.');
  if (url.username || url.password)
    throw new LocalLensError(
      'invalid_endpoint',
      'Credentials are not supported in the Ollama endpoint URL.',
    );
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const exactLocalhost = hostname === 'localhost';
  let range: string | undefined;
  if (ipaddr.isValid(hostname)) range = ipaddr.process(hostname).range();
  const loopback = exactLocalhost || range === 'loopback';
  const privateAddress = range === 'private' || range === 'uniqueLocal' || range === 'linkLocal';
  if (!loopback && (!allowLan || !privateAddress))
    throw new LocalLensError(
      'endpoint_not_local',
      allowLan
        ? 'Only loopback and private-network IP addresses are supported. Public endpoints are blocked.'
        : 'This endpoint is not on this device. Enable the LAN warning acknowledgement to use it.',
    );
  url.pathname = url.pathname.replace(/\/+$/, '');
  url.search = '';
  url.hash = '';
  return url;
}

function mappedError(status: number, detail: string): LocalLensError {
  const lower = detail.toLowerCase();
  if (status === 401 || status === 403)
    return new LocalLensError(
      'cors',
      'Ollama is running but blocked LocalLens generation requests. Restart Ollama with this extension origin allowed, then try again.',
      detail,
    );
  if (status === 404 || /model.*not found|pull model/.test(lower))
    return new LocalLensError(
      'model_missing',
      'The selected model is not installed. Install it or choose an available model.',
      detail,
    );
  if (/context|token.*limit|too long/.test(lower))
    return new LocalLensError(
      'context_exceeded',
      'This page exceeded the selected model’s usable context window. LocalLens will retry using smaller sections.',
      detail,
    );
  return new LocalLensError('provider_error', 'Ollama returned an error. Try again.', detail);
}

async function errorDetail(response: Response): Promise<string> {
  try {
    const data = (await readBoundedJson(response, MAX_ERROR_BYTES)) as { error?: unknown };
    return typeof data.error === 'string' ? data.error : response.statusText;
  } catch {
    return response.statusText;
  }
}

function timeoutSignal(signal: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException('Timed out', 'TimeoutError')),
    timeoutMs,
  );
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', abort, { once: true });
  return {
    signal: controller.signal,
    clear: () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    },
  };
}

export class OllamaProvider implements LocalLLMProvider {
  private readonly endpoint: URL;
  private readonly fetcher: typeof fetch;

  constructor(baseUrl: string, allowLan = false, fetcher: typeof fetch = fetch) {
    this.endpoint = validateEndpoint(baseUrl, allowLan);
    // Native Window.fetch rejects method-style calls because `this.fetcher(...)`
    // supplies the provider as its receiver. Keep a lexical wrapper so both the
    // browser implementation and injected test clients are called as functions.
    this.fetcher = (input, init) => fetcher(input, init);
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const timed = timeoutSignal(signal, 8_000);
    try {
      const response = await this.fetcher(new URL('/api/tags', this.endpoint), {
        signal: timed.signal,
        redirect: 'error',
      });
      if (!response.ok) throw mappedError(response.status, await errorDetail(response));
      const parsed = tagsSchema.safeParse(await readBoundedJson(response, MAX_TAGS_BYTES));
      if (!parsed.success)
        throw new LocalLensError(
          'malformed_response',
          'Ollama returned an unexpected model list.',
          parsed.error.message,
        );
      return parsed.data.models.map((model) => ({
        name: model.name,
        size: model.size,
        parameterSize: model.details?.parameter_size,
      }));
    } catch (error) {
      if (error instanceof LocalLensError) throw error;
      if (error instanceof SyntaxError)
        throw new LocalLensError(
          'malformed_response',
          'Ollama returned malformed JSON.',
          error.message,
        );
      if (
        timed.signal.reason instanceof DOMException &&
        timed.signal.reason.name === 'TimeoutError'
      )
        throw new LocalLensError('timeout', 'The Ollama connection test timed out.');
      if (signal?.aborted) throw new LocalLensError('cancelled', 'Generation was cancelled.');
      throw new LocalLensError(
        'unreachable',
        'LocalLens could not reach Ollama at ' +
          this.endpoint.origin +
          '. Start Ollama, then test the connection again.',
        error instanceof Error ? error.message : undefined,
      );
    } finally {
      timed.clear();
    }
  }

  async testConnection(signal?: AbortSignal): Promise<ConnectionStatus> {
    const models = await this.listModels(signal);
    return {
      ok: true,
      models,
      message: models.length
        ? 'Connected · ' + models.length + ' model' + (models.length === 1 ? '' : 's')
        : 'Ollama is running, but no compatible model was found.',
    };
  }

  async *generate(request: GenerationRequest): AsyncIterable<GenerationEvent> {
    const timed = timeoutSignal(request.signal, request.timeoutMs ?? 180_000);
    let response: Response;
    try {
      response = await this.fetcher(new URL('/api/generate', this.endpoint), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: request.model,
          prompt: request.prompt,
          system: request.system,
          stream: request.stream,
          format: request.formatSchema ?? 'json',
          options: {
            temperature: request.temperature,
            num_ctx: OLLAMA_CONTEXT_TOKENS,
            num_predict: Math.max(
              128,
              Math.min(request.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS),
            ),
          },
        }),
        signal: timed.signal,
        redirect: 'error',
      });
      if (!response.ok) throw mappedError(response.status, await errorDetail(response));
      if (!request.stream) {
        const parsed = generationSchema.safeParse(
          await readBoundedJson(response, MAX_GENERATION_BYTES),
        );
        if (!parsed.success)
          throw new LocalLensError('malformed_response', 'Ollama returned malformed JSON.');
        if (parsed.data.error) throw mappedError(500, parsed.data.error);
        yield { type: 'complete', text: parsed.data.response };
        return;
      }
      if (!response.body)
        throw new LocalLensError('malformed_response', 'Ollama returned an empty stream.');
      let buffer = '';
      let complete = '';
      const maxOutputChars = 500_000;
      let receivedBytes = 0;
      const decoder = new TextDecoder();
      const reader = response.body.getReader();
      try {
        while (true) {
          const next = await reader.read();
          if (next.done) break;
          const chunk = next.value;
          receivedBytes += chunk.byteLength;
          if (receivedBytes > MAX_GENERATION_BYTES) {
            await reader.cancel();
            throw new LocalLensError(
              'malformed_response',
              'Ollama returned an unexpectedly large response.',
            );
          }
          buffer += decoder.decode(chunk, { stream: true });
          if (buffer.length > maxOutputChars)
            throw new LocalLensError(
              'malformed_response',
              'Ollama returned an unexpectedly large streaming event.',
            );
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            if (!line.trim()) continue;
            let value: unknown;
            try {
              value = JSON.parse(line);
            } catch {
              yield { type: 'warning', message: 'Ignored one malformed streaming event.' };
              continue;
            }
            const parsed = generationSchema.safeParse(value);
            if (!parsed.success) {
              yield { type: 'warning', message: 'Ignored one invalid streaming event.' };
              continue;
            }
            if (parsed.data.error) throw mappedError(500, parsed.data.error);
            if (parsed.data.response) {
              complete += parsed.data.response;
              if (complete.length > maxOutputChars)
                throw new LocalLensError(
                  'malformed_response',
                  'Ollama returned an unexpectedly large response.',
                );
              yield { type: 'token', text: parsed.data.response };
            }
          }
        }
        if (buffer.trim()) {
          let parsed: z.infer<typeof generationSchema> | undefined;
          try {
            const candidate = generationSchema.safeParse(JSON.parse(buffer));
            if (candidate.success) parsed = candidate.data;
            else yield { type: 'warning', message: 'Ignored one invalid final streaming event.' };
          } catch {
            yield { type: 'warning', message: 'Ignored one malformed final streaming event.' };
          }
          if (parsed?.error) throw mappedError(500, parsed.error);
          if (parsed?.response) {
            complete += parsed.response;
            if (complete.length > maxOutputChars)
              throw new LocalLensError(
                'malformed_response',
                'Ollama returned an unexpectedly large response.',
              );
          }
        }
      } finally {
        reader.releaseLock();
      }
      yield { type: 'complete', text: complete };
    } catch (error) {
      if (error instanceof LocalLensError) throw error;
      if (request.signal?.aborted)
        throw new LocalLensError('cancelled', 'Generation was cancelled.');
      if (
        timed.signal.reason instanceof DOMException &&
        timed.signal.reason.name === 'TimeoutError'
      )
        throw new LocalLensError('timeout', 'Generation timed out. Try a smaller page or model.');
      throw new LocalLensError(
        'unreachable',
        'LocalLens could not reach Ollama at ' + this.endpoint.origin + '. Start Ollama and retry.',
        error instanceof Error ? error.message : undefined,
      );
    } finally {
      timed.clear();
    }
  }
}
