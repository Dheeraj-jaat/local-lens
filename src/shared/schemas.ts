import { z } from 'zod';

export const summaryModes = ['quick', 'standard', 'detailed', 'simple'] as const;
export type SummaryMode = (typeof summaryModes)[number];

export const sectionSchema = z.object({
  id: z.string().regex(/^S\d+$/),
  heading: z.string().max(240).optional(),
  text: z.string().min(1).max(500_000),
  order: z.number().int().nonnegative(),
});

export const extractedDocumentSchema = z.object({
  url: z.string().url().max(10_000),
  title: z.string().max(1_000),
  siteName: z.string().max(1_000).optional(),
  author: z.string().max(1_000).optional(),
  publishedAt: z.string().max(1_000).optional(),
  language: z.string().max(100).optional(),
  description: z.string().max(10_000).optional(),
  selectionUsed: z.boolean(),
  sections: z.array(sectionSchema).min(1).max(100_000),
  characterCount: z.number().int().nonnegative(),
  wordCount: z.number().int().nonnegative(),
  extractionMethod: z.enum(['selection', 'readability', 'semantic', 'body']),
  truncated: z.boolean(),
});
export type ExtractedDocument = z.infer<typeof extractedDocumentSchema>;
export type ExtractedSection = z.infer<typeof sectionSchema>;

export const summaryResultSchema = z.object({
  overview: z.string().min(1).max(20_000),
  keyPoints: z
    .array(
      z.object({
        text: z.string().min(1).max(10_000),
        sourceSectionIds: z.array(z.string().max(40)).max(100),
      }),
    )
    .max(100),
  notableFacts: z
    .array(
      z.object({
        label: z.string().min(1).max(500),
        value: z.string().min(1).max(10_000),
        sourceSectionIds: z.array(z.string().max(40)).max(100),
      }),
    )
    .max(100),
  caveats: z.array(z.string().max(10_000)).max(100),
  takeaway: z.string().max(20_000).optional(),
  coverage: z.object({
    sectionsProcessed: z.number().int().nonnegative(),
    sectionsAvailable: z.number().int().nonnegative(),
    truncated: z.boolean(),
  }),
});
export type SummaryResult = z.infer<typeof summaryResultSchema> & {
  validationWarning?: string;
  unvalidatedOutput?: string;
};

export const settingsSchema = z.object({
  baseUrl: z.string().url(),
  model: z.string().trim().min(1).max(120),
  defaultMode: z.enum(summaryModes),
  language: z.string().trim().min(1).max(80),
  maxInputChars: z.number().int().min(4_000).max(500_000),
  temperature: z.number().min(0).max(0.5),
  streaming: z.boolean(),
  allowLan: z.boolean(),
});
export type Settings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  baseUrl: 'http://127.0.0.1:11434',
  model: 'gemma3:4b',
  defaultMode: 'standard',
  language: 'Same as source',
  maxInputChars: 80_000,
  temperature: 0.1,
  streaming: true,
  allowLan: false,
};

export const extractRequestSchema = z.object({
  type: z.literal('LOCAL_LENS_EXTRACT'),
  selectionOnly: z.boolean(),
  maxChars: z.number().int().positive(),
});
export const extractResponseSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), document: extractedDocumentSchema }),
  z.object({ ok: z.literal(false), code: z.string(), message: z.string() }),
]);
export type ExtractResponse = z.infer<typeof extractResponseSchema>;
