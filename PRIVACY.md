# LocalLens Privacy Notice

LocalLens has no analytics, telemetry, advertising, accounts, cloud backend, or remote fallback.

Only after a summarize click, it identifies the active tab and reads text and common article metadata currently present in that tab's DOM: URL, title, site/author/date when available, description, language, headings, paragraphs, lists, quotations, captions, and modest table text. Selection mode reads only the current selection. Extraction uses a clone and does not modify the page. HTTP/HTTPS site access is granted at installation so the side panel works after tab changes without repeated prompts; no persistent content script is registered.

Extracted text goes only to the endpoint shown in Settings. The default, `http://127.0.0.1:11434`, is Ollama on the same computer. A private-network IP means that machine receives page content and the UI warns before saving it. Public endpoints are blocked.

Only settings and harmless UI preferences are stored in `chrome.storage.local`. Page bodies and summaries remain in panel memory and are discarded when the panel reloads. Ollama may keep its own operating-system logs and model cache.

LocalLens does not collect or store browsing history, background page contents, credentials, profiles, usage events, or crash reports. It does not execute links or commands from source text or model output.

Browser-internal pages, stores, inaccessible frames, hidden/paywalled text, unloaded pagination, and content absent from the DOM cannot be extracted. Adversarial source instructions are treated as data, but no prompt-injection defense is perfect. A local process or trusted LAN host controlling Ollama can see requests sent to it.
