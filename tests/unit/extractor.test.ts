import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import {
  collectMetadata,
  extractDocument,
  isSupportedUrl,
  normalizeWhitespace,
} from '../../src/content/extractor';

function fixture(name: string) {
  const html = readFileSync(resolve('tests/fixtures', name), 'utf8');
  return new JSDOM(html, { url: 'https://example.test/' + name }).window.document;
}

describe('content extraction', () => {
  it('normalizes whitespace without changing words', () => {
    expect(normalizeWhitespace('  one\u00a0 two \n\n\n three ')).toBe('one two\nthree');
  });

  it('rejects privileged browser URLs', () => {
    expect(isSupportedUrl('chrome://settings')).toBe(false);
    expect(isSupportedUrl('brave://extensions')).toBe(false);
    expect(isSupportedUrl('https://example.com')).toBe(true);
  });

  it('extracts metadata and readable sections', () => {
    const result = extractDocument(
      fixture('article.html'),
      'https://example.test/article',
      false,
      50_000,
    );
    expect(result.author).toBe('Ada Rivera');
    expect(result.publishedAt).toBe('2026-01-12');
    expect(result.sections.map((section) => section.text).join(' ')).toContain(
      '3,000 autonomous floats',
    );
    expect(result.sections.map((section) => section.text).join(' ')).not.toContain('Subscribe');
    expect(result.sections.every((section, index) => section.id === 'S' + (index + 1))).toBe(true);
  });

  it('uses JSON-LD article metadata', () => {
    const data = collectMetadata(fixture('news.html'), 'https://example.test/news');
    expect(data.title).toBe('New transit line opens');
    expect(data.author).toBe('Mina Shah');
    expect(data.publishedAt).toBe('2026-04-02');
  });

  it('handles invalid metadata and semantic fallback', () => {
    const result = extractDocument(
      fixture('misleading-metadata.html'),
      'https://example.test/misleading',
      false,
      20_000,
    );
    expect(result.title).toBe('Correct visible title');
    expect(result.sections[0]?.text).toContain('structured metadata');
  });

  it('deduplicates boilerplate and retains table text', () => {
    const repeated = extractDocument(
      fixture('repeated.html'),
      'https://example.test/repeated',
      false,
      20_000,
    );
    expect(
      repeated.sections.filter((section) => section.text.includes('83 millimetres')),
    ).toHaveLength(1);
    const table = extractDocument(
      fixture('table.html'),
      'https://example.test/table',
      false,
      20_000,
    );
    expect(table.sections.map((section) => section.text).join(' ')).toContain('120,000');
  });

  it('extracts only selected text and reports an empty selection', () => {
    const document = fixture('article.html');
    const result = extractDocument(
      document,
      'https://example.test/article',
      true,
      1_000,
      '  only this text  ',
    );
    expect(result.selectionUsed).toBe(true);
    expect(result.sections[0]?.text).toBe('only this text');
    expect(() =>
      extractDocument(document, 'https://example.test/article', true, 1_000, ' '),
    ).toThrow('no_selection');
  });

  it('supports non-English and DOM-rendered content', () => {
    expect(
      extractDocument(fixture('non-english.html'), 'https://example.test/es', false, 20_000)
        .language,
    ).toBe('es');
    expect(
      extractDocument(fixture('client-rendered.html'), 'https://example.test/app', false, 20_000)
        .characterCount,
    ).toBeGreaterThan(50);
  });

  it('extracts Wikipedia-style and navigation-heavy fixtures', () => {
    const wiki = extractDocument(
      fixture('wikipedia.html'),
      'https://en.wikipedia.org/wiki/Local_inference',
      false,
      20_000,
    );
    expect(wiki.sections.map((section) => section.text).join(' ')).toContain('Local inference');
    const navigation = extractDocument(
      fixture('navigation-heavy.html'),
      'https://example.test/noisy',
      false,
      20_000,
    );
    expect(navigation.sections.map((section) => section.text).join(' ')).not.toContain('Login');
  });

  it('discloses configured input truncation', () => {
    const selected = extractDocument(
      fixture('article.html'),
      'https://example.test/article',
      true,
      10,
      'This selected passage is longer than ten characters.',
    );
    expect(selected.truncated).toBe(true);
    expect(selected.characterCount).toBe(10);
  });

  it('ignores oversized JSON-LD before parsing metadata', () => {
    const dom = new JSDOM(
      '<html><head><title>Bounded title</title><script type="application/ld+json">' +
        ' '.repeat(256_001) +
        '</script></head><body><main><p>Visible bounded content for extraction.</p></main></body></html>',
      { url: 'https://example.test/bounded' },
    );
    expect(collectMetadata(dom.window.document, dom.window.location.href).title).toBe(
      'Bounded title',
    );
  });

  it('rejects a giant text node before cloning in page and selection modes', () => {
    const dom = new JSDOM('<main><p>' + 'x'.repeat(2_000_001) + '</p></main>', {
      url: 'https://example.test/oversized',
    });
    expect(() =>
      extractDocument(dom.window.document, dom.window.location.href, false, 80_000),
    ).toThrow('content_too_large');
    expect(() =>
      extractDocument(dom.window.document, dom.window.location.href, true, 80_000, 'selected'),
    ).toThrow('content_too_large');
  });
});
