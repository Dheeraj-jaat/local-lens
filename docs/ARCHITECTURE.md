# Architecture

## Request flow

```text
Toolbar click → MV3 worker opens side panel
User action → capture tab ID and URL → inject standalone extractor into the active page
DOM clone → noise removal → Readability → semantic/body fallback → structured sections
Sections → prompt boundary → direct local Ollama request → validated stream
Short document → final structured summary
Long document → sequential chunk summaries → deduplicated final synthesis
Validated result → React text nodes + inspectable local source passages
```

The captured tab is resolved once at extraction. Navigation after the snapshot cannot mix a second page into the job. Page text remains in panel memory only. Worker suspension does not affect an active job because the panel owns generation.

## Boundaries

- **UI:** `src/sidepanel` displays state and invokes explicit user actions. It renders no raw HTML.
- **Extraction:** `src/content` is built as a standalone IIFE, injected only on demand, and has no provider/settings privilege.
- **Messaging:** runtime responses are schema-validated; the extractor accepts only a narrow discriminated request.
- **Provider:** `LocalLLMProvider` separates Ollama from orchestration. The Ollama adapter validates endpoints, tags, stream events, errors, timeouts, and cancellation.
- **Prompts:** one module owns system/data boundaries and output schema instructions.
- **Summarization:** section-aware chunks run sequentially; a final pass combines partials. Invalid output gets one fact-preserving repair attempt.
- **Storage:** only validated settings are persisted. Extracted content and summaries are not.

## Permissions

`scripting` supports explicit extraction after a summary click; no persistent content script is registered. `sidePanel` supplies the UI surface and `storage` holds preferences. HTTP/HTTPS host access is granted at installation so the persistent side panel can identify and read the active page reliably after tab changes. Endpoint validation still limits model traffic to loopback or explicitly acknowledged private-network addresses.

## Security properties

Source text has zero tools and cannot modify settings, permissions, destinations, or browser state. Output citations must resolve to extracted section IDs. The CSP has no remote script source, object source, or mutable base URL. See `SECURITY.md` for limitations.
