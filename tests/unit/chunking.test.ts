import { chunkSections, estimateTokens } from '../../src/summarization/chunking';

describe('chunking', () => {
  it('estimates empty and ordinary input', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('one two three four')).toBeGreaterThanOrEqual(5);
  });

  it('splits long sections and applies bounded overlap', () => {
    const text = Array.from(
      { length: 500 },
      (_, index) => 'Sentence ' + index + ' has factual content.',
    ).join(' ');
    const chunks = chunkSections([{ id: 'S1', heading: 'Facts', text, order: 0 }], 300, 50);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every((chunk) => chunk.estimatedTokens > 0)).toBe(true);
    expect(chunks[1]?.text).toContain('</section>');
  });

  it('keeps short heading sections coherent', () => {
    const chunks = chunkSections([
      { id: 'S1', heading: 'One', text: 'Alpha fact.', order: 0 },
      { id: 'S2', heading: 'Two', text: 'Beta fact.', order: 1 },
    ]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.text).toContain('Heading: Two');
  });
});
