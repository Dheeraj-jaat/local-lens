import type { ExtractedSection } from '../shared/schemas';

export interface ContentChunk {
  index: number;
  sections: ExtractedSection[];
  text: string;
  estimatedTokens: number;
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  const words = text.trim().split(/\s+/u).length;
  const nonAscii = [...text].filter((character) => character.charCodeAt(0) > 127).length;
  return Math.ceil(words * 1.35 + nonAscii * 0.5);
}

function sectionText(section: ExtractedSection): string {
  return (
    '<section id="' +
    section.id +
    '">' +
    (section.heading ? '\nHeading: ' + section.heading : '') +
    '\n' +
    section.text +
    '\n</section>'
  );
}

function splitText(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const paragraphs = text.split(/\n{2,}/);
  const parts: string[] = [];
  let current = '';
  for (const paragraph of paragraphs) {
    const units =
      paragraph.length > maxChars
        ? (paragraph.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [paragraph])
        : [paragraph];
    for (const unit of units) {
      if (current && current.length + unit.length + 2 > maxChars) {
        parts.push(current.trim());
        current = '';
      }
      if (unit.length > maxChars) {
        if (current) parts.push(current.trim());
        current = '';
        for (let index = 0; index < unit.length; index += maxChars)
          parts.push(unit.slice(index, index + maxChars).trim());
      } else current += (current ? '\n\n' : '') + unit;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts.filter(Boolean);
}

export function chunkSections(
  sections: ExtractedSection[],
  maxTokens = 6_000,
  overlapChars = 180,
): ContentChunk[] {
  const maxChars = Math.max(1_000, Math.floor(maxTokens * 3.4));
  const expanded = sections.flatMap((section) =>
    splitText(section.text, maxChars).map((text) => ({
      ...section,
      text,
    })),
  );
  const chunks: ContentChunk[] = [];
  let group: ExtractedSection[] = [];
  let length = 0;
  const flush = () => {
    if (!group.length) return;
    const text = group.map(sectionText).join('\n\n');
    chunks.push({
      index: chunks.length,
      sections: group,
      text,
      estimatedTokens: estimateTokens(text),
    });
    const last = group.at(-1);
    group = last && overlapChars > 0 ? [{ ...last, text: last.text.slice(-overlapChars) }] : [];
    length = group.reduce((sum, section) => sum + sectionText(section).length, 0);
  };
  for (const section of expanded) {
    const textLength = sectionText(section).length;
    if (group.length && length + textLength > maxChars) flush();
    group.push(section);
    length += textLength;
  }
  flush();
  return chunks;
}
