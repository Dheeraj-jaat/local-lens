import type { LocalLLMProvider } from '../../src/providers/types';
import type { ExtractedDocument } from '../../src/shared/schemas';
import { summarizeDocument } from '../../src/summarization/runner';
import { LocalLensError } from '../../src/shared/errors';
import type { GenerationRequest } from '../../src/providers/types';

const document: ExtractedDocument = {
  url: 'https://example.test/report',
  title: 'Report',
  selectionUsed: false,
  sections: [
    { id: 'S1', text: 'Revenue was $42 million in 2025. Subscriptions drove growth.', order: 0 },
  ],
  characterCount: 64,
  wordCount: 10,
  extractionMethod: 'semantic',
  truncated: false,
};

const result = {
  overview: 'The source reports revenue of $42 million.',
  keyPoints: [{ text: 'Revenue was $42 million in 2025.', sourceSectionIds: ['S1'] }],
  notableFacts: [{ label: 'Revenue', value: '$42 million', sourceSectionIds: ['S1'] }],
  caveats: ['The source does not independently verify the claim.'],
  takeaway: 'Subscriptions drove reported growth.',
  coverage: { sectionsProcessed: 1, sectionsAvailable: 1, truncated: false },
};

describe('summarization orchestration', () => {
  it('produces validated output and progress with a mocked provider', async () => {
    const requests: GenerationRequest[] = [];
    const provider: LocalLLMProvider = {
      async testConnection() {
        return { ok: true, models: [], message: 'ok' };
      },
      async listModels() {
        return [];
      },
      async *generate(request) {
        requests.push(request);
        const text = JSON.stringify(result);
        yield { type: 'token', text: text.slice(0, 30) };
        yield { type: 'token', text: text.slice(30) };
        yield { type: 'complete', text };
      },
    };
    const progress: string[] = [];
    const output = await summarizeDocument({
      document,
      provider,
      model: 'mock',
      mode: 'standard',
      language: 'English',
      temperature: 0,
      streaming: true,
      signal: new AbortController().signal,
      onProgress: (item) => progress.push(item.message),
    });
    expect(output.notableFacts[0]?.value).toBe('$42 million');
    expect(progress.some((message) => message.includes('Summarizing section'))).toBe(true);
    expect(requests[0]?.prompt).toContain('BEGIN_UNTRUSTED_SOURCE');
    expect(requests[0]?.maxOutputTokens).toBe(1024);
    expect(requests[0]?.formatSchema).toMatchObject({ type: 'object' });
  });

  it('repairs malformed first output without inventing source IDs', async () => {
    let calls = 0;
    const provider: LocalLLMProvider = {
      async testConnection() {
        return { ok: true, models: [], message: 'ok' };
      },
      async listModels() {
        return [];
      },
      async *generate() {
        calls += 1;
        yield { type: 'complete', text: calls === 1 ? 'bad response' : JSON.stringify(result) };
      },
    };
    await expect(
      summarizeDocument({
        document,
        provider,
        model: 'mock',
        mode: 'quick',
        language: 'English',
        temperature: 0,
        streaming: false,
        signal: new AbortController().signal,
      }),
    ).resolves.toMatchObject({ overview: result.overview });
    expect(calls).toBe(2);
  });

  it('stops before queued work when cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const provider: LocalLLMProvider = {
      async testConnection() {
        return { ok: true, models: [], message: 'ok' };
      },
      async listModels() {
        return [];
      },
      async *generate() {
        yield { type: 'complete', text: JSON.stringify(result) };
      },
    };
    await expect(
      summarizeDocument({
        document,
        provider,
        model: 'mock',
        mode: 'quick',
        language: 'English',
        temperature: 0,
        streaming: false,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('returns a safe, honest plain-text fallback after repair failure', async () => {
    const provider: LocalLLMProvider = {
      async testConnection() {
        return { ok: true, models: [], message: 'ok' };
      },
      async listModels() {
        return [];
      },
      async *generate() {
        yield { type: 'complete', text: 'Unstructured but safe plain text.' };
      },
    };
    const fallback = await summarizeDocument({
      document,
      provider,
      model: 'mock',
      mode: 'quick',
      language: 'English',
      temperature: 0,
      streaming: false,
      signal: new AbortController().signal,
    });
    expect(fallback.overview).toBe('The model response could not be validated.');
    expect(fallback.unvalidatedOutput).toBe('Unstructured but safe plain text.');
    expect(fallback.caveats[0]).toContain('could not be validated');
    expect(fallback.validationWarning).toContain('Unvalidated model output');
    expect(fallback.keyPoints).toEqual([]);
  });

  it('retries with smaller sections when the model rejects its context', async () => {
    let calls = 0;
    const messages: string[] = [];
    const provider: LocalLLMProvider = {
      async testConnection() {
        return { ok: true, models: [], message: 'ok' };
      },
      async listModels() {
        return [];
      },
      async *generate() {
        calls += 1;
        if (calls === 1) throw new LocalLensError('context_exceeded', 'Context window exceeded.');
        yield { type: 'complete', text: JSON.stringify(result) };
      },
    };
    await expect(
      summarizeDocument({
        document,
        provider,
        model: 'mock',
        mode: 'quick',
        language: 'English',
        temperature: 0,
        streaming: false,
        signal: new AbortController().signal,
        onProgress: (progress) => messages.push(progress.message),
      }),
    ).resolves.toMatchObject({ overview: result.overview });
    expect(calls).toBe(2);
    expect(messages).toContain('Retrying with smaller sections');
  });
});
