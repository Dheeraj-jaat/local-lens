import { parseSummaryResult } from '../../src/summarization/runner';

const valid = JSON.stringify({
  overview: 'Revenue was reported as $42 million.',
  keyPoints: [{ text: 'Revenue was $42 million in 2025.', sourceSectionIds: ['S1'] }],
  notableFacts: [{ label: 'Revenue', value: '$42 million', sourceSectionIds: ['S1'] }],
  caveats: ['This is a company claim.'],
  takeaway: 'Subscriptions drove reported growth.',
  coverage: { sectionsProcessed: 1, sectionsAvailable: 1, truncated: false },
});

describe('summary output validation', () => {
  it('accepts factual structured output with existing citations', () => {
    const result = parseSummaryResult(valid, new Set(['S1']));
    expect(result?.notableFacts[0]?.value).toBe('$42 million');
    expect(result?.keyPoints[0]?.text).not.toContain('evil.example');
  });

  it('rejects invented section references and malformed output', () => {
    expect(parseSummaryResult(valid.replaceAll('S1', 'S9'), new Set(['S1']))).toBeUndefined();
    expect(parseSummaryResult('not json', new Set(['S1']))).toBeUndefined();
  });
});
