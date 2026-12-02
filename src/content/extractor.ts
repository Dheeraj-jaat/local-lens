import { Readability } from '@mozilla/readability';
import type { ExtractedDocument, ExtractedSection } from '../shared/schemas';

const NOISE_SELECTOR = [
  'script',
  'style',
  'noscript',
  'nav',
  'footer',
  'form',
  'button',
  'input',
  'select',
  'textarea',
  '[hidden]',
  '[aria-hidden="true"]',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="complementary"]',
  '.advertisement',
  '.ad',
  '.ads',
  '.cookie-banner',
  '.newsletter-signup',
].join(',');

const STRUCTURE_SELECTOR = 'h1,h2,h3,h4,h5,h6,p,li,blockquote,figcaption,caption,td,th,pre';

export function normalizeWhitespace(value: string): string {
  return value
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function isSupportedUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'file:'
    );
  } catch {
    return false;
  }
}

function meta(document: Document, ...selectors: string[]): string | undefined {
  for (const selector of selectors) {
    const content = document.querySelector<HTMLMetaElement>(selector)?.content;
    if (content?.trim()) return normalizeWhitespace(content.slice(0, 10_000));
  }
  return undefined;
}

function jsonLdArticle(document: Document): Record<string, unknown> | undefined {
  const nodes = document.querySelectorAll<HTMLScriptElement>('script[type="application/ld+json"]');
  for (let index = 0; index < Math.min(nodes.length, 20); index += 1) {
    const node = nodes[index];
    if (!node) continue;
    try {
      const source = node.textContent ?? '';
      if (source.length > 256_000) continue;
      const parsed: unknown = JSON.parse(source);
      const values = Array.isArray(parsed) ? parsed : [parsed];
      const flattened = values.flatMap((value) => {
        if (value && typeof value === 'object' && '@graph' in value) {
          const graph = (value as { '@graph'?: unknown })['@graph'];
          return Array.isArray(graph) ? graph : [];
        }
        return [value];
      });
      const article = flattened.find((value) => {
        if (!value || typeof value !== 'object') return false;
        const type = (value as Record<string, unknown>)['@type'];
        const types = Array.isArray(type) ? type : [type];
        return types.some((item) => typeof item === 'string' && /article|posting/i.test(item));
      });
      if (article && typeof article === 'object') return article as Record<string, unknown>;
    } catch {
      // Invalid page metadata is ignored.
    }
  }
  return undefined;
}

function stringValue(value: unknown, depth = 0): string | undefined {
  if (depth > 4) return undefined;
  if (typeof value === 'string' && value.trim()) return normalizeWhitespace(value);
  if (value && typeof value === 'object' && 'name' in value)
    return stringValue((value as Record<string, unknown>).name, depth + 1);
  if (Array.isArray(value))
    return (
      value
        .slice(0, 20)
        .map((item) => stringValue(item, depth + 1))
        .filter(Boolean)
        .join(', ') || undefined
    );
  return undefined;
}

function clip(value: string | undefined, maxLength: number): string | undefined {
  return value?.slice(0, maxLength);
}

export function collectMetadata(document: Document, url: string) {
  const article = jsonLdArticle(document);
  const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href;
  return {
    url: (canonical && canonical.length <= 10_000 && isSupportedUrl(canonical)
      ? canonical
      : url
    ).slice(0, 10_000),
    title: (
      meta(document, 'meta[property="og:title"]', 'meta[name="twitter:title"]') ??
      stringValue(article?.headline) ??
      normalizeWhitespace(document.title)
    ).slice(0, 1_000),
    siteName: clip(meta(document, 'meta[property="og:site_name"]'), 1_000),
    author: clip(
      stringValue(article?.author) ??
        meta(document, 'meta[name="author"]', 'meta[property="article:author"]'),
      1_000,
    ),
    publishedAt: clip(
      stringValue(article?.datePublished) ??
        meta(document, 'meta[property="article:published_time"]', 'meta[name="date"]'),
      1_000,
    ),
    language: clip(document.documentElement.lang || undefined, 100),
    description: clip(
      meta(document, 'meta[name="description"]', 'meta[property="og:description"]'),
      10_000,
    ),
  };
}

function enforceDocumentBudget(document: Document, maxChars: number): void {
  if (document.getElementsByTagName('*').length > 100_000) throw new Error('content_too_large');
  const root = document.documentElement;
  if (!root) return;
  const maxTextChars = Math.max(2_000_000, maxChars * 4);
  const walker = document.createTreeWalker(root, 4);
  let textChars = 0;
  while (walker.nextNode()) {
    textChars += walker.currentNode.nodeValue?.length ?? 0;
    if (textChars > maxTextChars) throw new Error('content_too_large');
  }
}

function cleanClone(document: Document): Document {
  const clone = document.cloneNode(true) as Document;
  clone.querySelectorAll(NOISE_SELECTOR).forEach((node) => node.remove());
  clone.querySelectorAll<HTMLElement>('*').forEach((node) => {
    const style = node.getAttribute('style') ?? '';
    if (/display\s*:\s*none|visibility\s*:\s*hidden/i.test(style)) node.remove();
  });
  return clone;
}

function toSections(root: ParentNode, maxChars: number): ExtractedSection[] {
  const sections: ExtractedSection[] = [];
  const seen = new Set<string>();
  let heading: string | undefined;
  let used = 0;

  for (const element of root.querySelectorAll<HTMLElement>(STRUCTURE_SELECTOR)) {
    const text = normalizeWhitespace(element.textContent ?? '');
    if (!text || text.length < 2) continue;
    if (/^H[1-6]$/.test(element.tagName)) {
      heading = text.slice(0, 240);
      continue;
    }
    const fingerprint = text.toLocaleLowerCase().replace(/\W+/g, ' ').trim();
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    const remaining = maxChars - used;
    if (remaining <= 0) break;
    const bounded = text.slice(0, remaining);
    sections.push({
      id: 'S' + (sections.length + 1),
      heading,
      text: bounded,
      order: sections.length,
    });
    used += bounded.length;
  }

  if (!sections.length) {
    const text = normalizeWhitespace(root.textContent ?? '').slice(0, maxChars);
    if (text) sections.push({ id: 'S1', text, order: 0 });
  }
  return sections;
}

function finalize(
  document: Document,
  url: string,
  selectionUsed: boolean,
  sections: ExtractedSection[],
  extractionMethod: ExtractedDocument['extractionMethod'],
  truncated: boolean,
): ExtractedDocument {
  const text = sections.map((section) => section.text).join('\n');
  return {
    ...collectMetadata(document, url),
    selectionUsed,
    sections,
    characterCount: text.length,
    wordCount: text ? text.split(/\s+/u).length : 0,
    extractionMethod,
    truncated,
  };
}

export function extractDocument(
  source: Document,
  url: string,
  selectionOnly: boolean,
  maxChars: number,
  selectedText?: string,
): ExtractedDocument {
  if (!isSupportedUrl(url)) throw new Error('unsupported_page');
  enforceDocumentBudget(source, maxChars);
  if (selectionOnly) {
    const selected = normalizeWhitespace(
      selectedText ?? source.defaultView?.getSelection()?.toString() ?? '',
    );
    if (selected.length < 2) throw new Error('no_selection');
    return finalize(
      source,
      url,
      true,
      [{ id: 'S1', heading: 'Selected text', text: selected.slice(0, maxChars), order: 0 }],
      'selection',
      selected.length > maxChars,
    );
  }

  const clone = cleanClone(source);
  let readable: ReturnType<Readability['parse']> = null;
  try {
    readable = new Readability(clone.cloneNode(true) as Document, {
      maxElemsToParse: 100_000,
    }).parse();
  } catch {
    // The semantic fallback below remains bounded by the element-count guard.
  }
  if (readable?.content && normalizeWhitespace(readable.textContent ?? '').length >= 80) {
    const parsed = new DOMParser().parseFromString(readable.content, 'text/html');
    const sections = toSections(parsed.body, maxChars);
    if (sections.length)
      return finalize(
        source,
        url,
        false,
        sections,
        'readability',
        normalizeWhitespace(parsed.body.textContent ?? '').length > maxChars,
      );
  }
  const semantic =
    clone.querySelector('article') ??
    clone.querySelector('main') ??
    clone.querySelector('[role="main"]');
  const root = semantic ?? clone.body;
  const sections = toSections(root, maxChars);
  if (!sections.length || sections.every((section) => section.text.length < 2))
    throw new Error('empty_content');
  return finalize(
    source,
    url,
    false,
    sections,
    semantic ? 'semantic' : 'body',
    normalizeWhitespace(root.textContent ?? '').length > maxChars,
  );
}
