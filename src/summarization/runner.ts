import {
  buildAggregationPrompt,
  buildRepairPrompt,
  buildSummaryPrompt,
  SYSTEM_PROMPT,
} from '../prompts/builder';
import { LocalLensError } from '../shared/errors';
import {
  summaryResultSchema,
  type ExtractedDocument,
  type SummaryMode,
  type SummaryResult,
} from '../shared/schemas';
import type { LocalLLMProvider } from '../providers/types';
import { chunkSections } from './chunking';

export interface SummaryProgress {
  phase: 'preparing' | 'summarizing' | 'aggregating';
  current: number;
  total: number;
  message: string;
}

interface RunOptions {
  document: ExtractedDocument;
  provider: LocalLLMProvider;
  model: string;
  mode: SummaryMode;
  language: string;
  temperature: number;
  streaming: boolean;
  signal: AbortSignal;
  onProgress?: (progress: SummaryProgress) => void;
  onToken?: (text: string) => void;
}

const CONTENT_TOKEN_BUDGET = 1_800;
const PARTIAL_OUTPUT_TOKENS = 640;
const FINAL_OUTPUT_TOKENS = 1_024;
const AGGREGATION_INPUT_CHARS = 8_000;

const SUMMARY_FORMAT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    overview: { type: 'string' },
    keyPoints: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string' },
          sourceSectionIds: {
            type: 'array',
            minItems: 1,
            maxItems: 1,
            items: { type: 'string' },
          },
        },
        required: ['text', 'sourceSectionIds'],
      },
      maxItems: 8,
    },
    notableFacts: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          label: { type: 'string' },
          value: { type: 'string' },
          sourceSectionIds: {
            type: 'array',
            minItems: 1,
            maxItems: 1,
            items: { type: 'string' },
          },
        },
        required: ['label', 'value', 'sourceSectionIds'],
      },
      maxItems: 8,
    },
    caveats: { type: 'array', maxItems: 5, items: { type: 'string' } },
    takeaway: { type: 'string' },
    coverage: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sectionsProcessed: { type: 'integer' },
        sectionsAvailable: { type: 'integer' },
        truncated: { type: 'boolean' },
      },
      required: ['sectionsProcessed', 'sectionsAvailable', 'truncated'],
    },
  },
  required: ['overview', 'keyPoints', 'notableFacts', 'caveats', 'takeaway', 'coverage'],
};

export function parseSummaryResult(text: string, validIds: Set<string>): SummaryResult | undefined {
  try {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end < start) return undefined;
    const parsed = summaryResultSchema.safeParse(JSON.parse(text.slice(start, end + 1)));
    if (!parsed.success) return undefined;
    const cited = [
      ...parsed.data.keyPoints.flatMap((point) => point.sourceSectionIds),
      ...parsed.data.notableFacts.flatMap((fact) => fact.sourceSectionIds),
    ];
    if (cited.some((id) => !validIds.has(id.replace(/-P\d+$/, '')))) return undefined;
    return parsed.data;
  } catch {
    return undefined;
  }
}

async function generateText(
  provider: LocalLLMProvider,
  options: {
    model: string;
    prompt: string;
    temperature: number;
    stream: boolean;
    signal: AbortSignal;
    maxOutputTokens: number;
    onToken?: (text: string) => void;
  },
): Promise<string> {
  let output = '';
  for await (const event of provider.generate({
    model: options.model,
    prompt: options.prompt,
    system: SYSTEM_PROMPT,
    temperature: options.temperature,
    stream: options.stream,
    maxOutputTokens: options.maxOutputTokens,
    formatSchema: SUMMARY_FORMAT_SCHEMA,
    signal: options.signal,
  })) {
    if (event.type === 'token') {
      output += event.text;
      options.onToken?.(output);
    } else if (event.type === 'complete') output = event.text || output;
  }
  return output;
}

function batchPartials(partials: string[]): string[][] {
  const batches: string[][] = [];
  let batch: string[] = [];
  let chars = 0;
  for (const partial of partials) {
    if (batch.length && chars + partial.length > AGGREGATION_INPUT_CHARS) {
      batches.push(batch);
      batch = [];
      chars = 0;
    }
    batch.push(partial);
    chars += partial.length;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

async function aggregatePartials(options: RunOptions, partials: string[]): Promise<string> {
  let current = partials;
  while (current.length > 1) {
    const batches = batchPartials(current);
    const next: string[] = [];
    for (const batch of batches) {
      if (batch.length === 1) {
        next.push(batch[0] ?? '');
        continue;
      }
      next.push(
        await generateText(options.provider, {
          ...options,
          prompt: buildAggregationPrompt(options.document, options.mode, options.language, batch),
          stream: options.streaming && batches.length === 1,
          maxOutputTokens: batches.length === 1 ? FINAL_OUTPUT_TOKENS : PARTIAL_OUTPUT_TOKENS,
        }),
      );
    }
    if (next.length >= current.length)
      throw new LocalLensError('provider_error', 'Could not safely combine the page summary.');
    current = next;
  }
  return current[0] ?? '';
}

async function summarizeAtBudget(options: RunOptions, tokenBudget: number): Promise<SummaryResult> {
  const chunks = chunkSections(options.document.sections, tokenBudget);
  options.onProgress?.({
    phase: 'preparing',
    current: 0,
    total: chunks.length,
    message: 'Preparing ' + chunks.length + ' section' + (chunks.length === 1 ? '' : 's'),
  });
  const partials: string[] = [];
  for (const chunk of chunks) {
    if (options.signal.aborted) throw new LocalLensError('cancelled', 'Generation was cancelled.');
    options.onProgress?.({
      phase: 'summarizing',
      current: chunk.index + 1,
      total: chunks.length,
      message: 'Summarizing section ' + (chunk.index + 1) + ' of ' + chunks.length,
    });
    partials.push(
      await generateText(options.provider, {
        ...options,
        prompt: buildSummaryPrompt(
          options.document,
          options.mode,
          options.language,
          chunk.text,
          chunk.sections.map((section) => section.id),
        ),
        stream: chunks.length === 1 && options.streaming,
        maxOutputTokens: chunks.length === 1 ? FINAL_OUTPUT_TOKENS : PARTIAL_OUTPUT_TOKENS,
      }),
    );
  }
  let raw = partials[0] ?? '';
  if (partials.length > 1) {
    options.onProgress?.({
      phase: 'aggregating',
      current: chunks.length,
      total: chunks.length,
      message: 'Producing final summary',
    });
    raw = await aggregatePartials(options, partials);
  }
  const ids = new Set(options.document.sections.map((section) => section.id));
  let result = parseSummaryResult(raw, ids);
  if (!result) {
    const repaired = await generateText(options.provider, {
      ...options,
      prompt: buildRepairPrompt(raw, [...ids]),
      stream: false,
      maxOutputTokens: FINAL_OUTPUT_TOKENS,
      onToken: undefined,
    });
    result = parseSummaryResult(repaired, ids);
  }
  if (!result) {
    return {
      overview: 'The model response could not be validated.',
      keyPoints: [],
      notableFacts: [],
      caveats: [
        'The model response could not be validated after one repair attempt. This plain-text fallback has no verified source references.',
      ],
      validationWarning:
        'Unvalidated model output — treat the text below as untrusted and verify it against the source page.',
      unvalidatedOutput: raw.trim().slice(0, 20_000) || '(The model returned an empty response.)',
      coverage: {
        sectionsProcessed: options.document.sections.length,
        sectionsAvailable: options.document.sections.length,
        truncated: options.document.truncated,
      },
    };
  }
  return {
    ...result,
    coverage: {
      sectionsProcessed: options.document.sections.length,
      sectionsAvailable: options.document.sections.length,
      truncated: options.document.truncated,
    },
  };
}

export async function summarizeDocument(options: RunOptions): Promise<SummaryResult> {
  let tokenBudget = CONTENT_TOKEN_BUDGET;
  while (true) {
    try {
      return await summarizeAtBudget(options, tokenBudget);
    } catch (error) {
      if (
        !(error instanceof LocalLensError) ||
        error.code !== 'context_exceeded' ||
        tokenBudget <= 1_000 ||
        options.signal.aborted
      )
        throw error;
      tokenBudget = Math.max(1_000, Math.floor(tokenBudget / 2));
      options.onProgress?.({
        phase: 'preparing',
        current: 0,
        total: 0,
        message: 'Retrying with smaller sections',
      });
    }
  }
}
