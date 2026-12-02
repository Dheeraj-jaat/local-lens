import { extractDocument } from './extractor';
import type { ExtractResponse } from '../shared/schemas';

type ExtractRequest = { type: 'LOCAL_LENS_EXTRACT'; selectionOnly: boolean; maxChars: number };

chrome.runtime.onMessage.addListener(
  (message: unknown, _sender, sendResponse: (response: ExtractResponse) => void) => {
    if (
      message &&
      typeof message === 'object' &&
      (message as { type?: unknown }).type === 'LOCAL_LENS_PING'
    ) {
      sendResponse({ ok: false, code: 'pong', message: 'ready' });
      return false;
    }
    if (
      !message ||
      typeof message !== 'object' ||
      (message as { type?: unknown }).type !== 'LOCAL_LENS_EXTRACT' ||
      typeof (message as { selectionOnly?: unknown }).selectionOnly !== 'boolean' ||
      typeof (message as { maxChars?: unknown }).maxChars !== 'number' ||
      !Number.isFinite((message as { maxChars: number }).maxChars)
    )
      return false;
    const request = message as ExtractRequest;
    try {
      const documentSnapshot = extractDocument(
        document,
        location.href,
        request.selectionOnly === true,
        Math.max(1_000, Math.min(Number(request.maxChars) || 80_000, 500_000)),
      );
      sendResponse({ ok: true, document: documentSnapshot });
    } catch (error) {
      const code = error instanceof Error ? error.message : 'empty_content';
      const messages: Record<string, string> = {
        unsupported_page:
          'Chrome and Brave do not allow extensions to read this internal page. Open a normal webpage and try again.',
        no_selection: 'No text is selected. Highlight some webpage text, then try again.',
        empty_content: 'LocalLens could not find readable text on this page.',
        content_too_large:
          'This page contains too many DOM elements to process safely. Select the relevant text and summarize the selection instead.',
      };
      sendResponse({ ok: false, code, message: messages[code] ?? messages.empty_content });
    }
    return false;
  },
);
