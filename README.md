# LocalLens

LocalLens is a privacy-first Chrome and Brave side-panel extension that extracts useful text already present in the active tab and summarizes it with an Ollama model running on your device. It has no cloud fallback, analytics, ads, remote scripts, or automatic background page processing.

## Privacy in one minute

LocalLens reads a page only after you click **Summarize page** or **Summarize selection**. It sends the extracted snapshot only to the Ollama endpoint shown in Settings. The default is `http://127.0.0.1:11434`. Settings are persisted; page bodies and summaries are not. Browser access to HTTP and HTTPS pages is approved when the extension is installed, but no page script runs until a summary click. Private-LAN endpoints require a warning acknowledgement. Public endpoints are rejected.

Local execution still has limits: software on your machine with access to Ollama may see requests; a configured LAN host receives page text; and LocalLens can read only content present in the current DOM—not hidden, unloaded, paywalled, cross-origin iframe, or login-protected material.

## Features and architecture

- Manifest V3 side panel with quick, standard, detailed, and plain-language modes
- User-initiated page and selection extraction with Mozilla Readability and semantic fallbacks
- Structured local source IDs and inspectable source passages
- Sequential, section-aware long-document summarization and final synthesis
- Ollama discovery, NDJSON streaming, non-streaming mode, timeouts, and cancellation
- Runtime validation at extraction, settings, provider, and model-output boundaries
- Light/dark themes, reduced motion, keyboard focus, and live status announcements

The toolbar action opens a local panel. On a summary click, the panel injects a standalone extractor into the active HTTP/HTTPS page. It clones the DOM, removes noise, uses Readability or semantic fallbacks, and returns structured sections. The panel sends only those sections to Ollama and keeps the snapshot in memory for the current session. See [the architecture guide](docs/ARCHITECTURE.md).

## Prerequisites and Ollama

- Chrome 114+ or a current Brave release
- Node.js 20+ for development
- [Ollama](https://ollama.com/download) for real summaries

For this 16 GB Apple Silicon machine, `gemma3:4b` is the balanced default (about 3.3 GB). Smaller-memory systems can use `gemma3:1b` (about 815 MB). Systems with 24 GB or more may try `gemma3:12b` (about 8.1 GB), trading speed and memory for quality.

```sh
ollama serve
ollama pull gemma3:4b
```

Ollama may reject browser-extension origins unless allowed. For the unpacked build, use the
project helper; it derives and allows only this build's extension ID:

```sh
npm run ollama:start
```

For a separately installed package, pass the ID shown on the browser's extensions page:

```sh
npm run ollama:start -- your-extension-id
```

The exact manual equivalent is:

```sh
OLLAMA_ORIGINS=chrome-extension://your-extension-id ollama serve
```

Find the ID on the browser's extensions page. Do not use a wildcard origin. If the Ollama desktop app is already running, quit it before starting the CLI service. See [Ollama's origin guidance](https://docs.ollama.com/faq). LocalLens deliberately does not use Ollama cloud models.

## Build and install

```sh
npm install
npm run verify
npm run package
```

The unpacked build is `dist/` and the distributable is `local-lens-1.0.0.zip`. Use `npm run dev` for rebuild-on-change development.

### Chrome

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `dist`.
4. Click the LocalLens toolbar icon to open its side panel.

### Brave

1. Open `brave://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the same `dist` directory.
4. Click the LocalLens toolbar icon. If it is hidden, use Brave's sidebar/side-panel selector.

After rebuilding, click **Reload** on the extension card.

## First summary

1. Start Ollama and install a model.
2. Open a normal `http://` or `https://` article.
3. Open LocalLens, confirm the model in Settings, save, and use **Test**.
4. Choose a style and click **Summarize page**.
5. Click an `S1`/`S2` source chip to inspect the supporting passage.

For selection mode, highlight meaningful page text and click **Summarize selection**. It never silently falls back to the full page.

## Commands

| Command                               | Purpose                                       |
| ------------------------------------- | --------------------------------------------- |
| `npm run dev`                         | Watch extension entries                       |
| `npm run build`                       | Build panel, worker, and standalone extractor |
| `npm run typecheck` / `lint`          | Strict static checks                          |
| `npm run format` / `format:check`     | Apply/check formatting                        |
| `npm test`                            | Unit and integration suites                   |
| `npm run test:e2e`                    | Brave/Chromium extension smoke test           |
| `npm run verify`                      | Non-interactive release checks                |
| `npm run package`                     | Rebuild and create the ZIP                    |
| `npm run evaluate:model -- gemma3:4b` | Optional real-model factual smoke evaluation  |

## Project structure and limitations

`src/content` isolates extraction; `src/sidepanel` owns the React UI and ephemeral job; `src/providers` contains the provider interface and Ollama adapter; `src/prompts` centralizes guarded prompts; `src/summarization` owns chunking/orchestration; `src/shared` contains validated contracts; `tests` contains deterministic fixtures and suites.

See [troubleshooting](docs/TROUBLESHOOTING.md), [manual release checks](docs/MANUAL_TESTING.md), [privacy](PRIVACY.md), and [security](SECURITY.md). LocalLens cannot read browser-internal/store pages, inaccessible frames, closed shadow roots, unloaded pagination, or content absent from the DOM. Readability is heuristic. Citations identify a page passage; they do not prove the page is correct.

Future improvements include per-model context discovery, optional passage scrolling, more local providers, richer quality evaluation, and store packaging after independent review.
