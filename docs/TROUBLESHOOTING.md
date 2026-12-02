# Troubleshooting

## Ollama is not installed

Install it from [ollama.com/download](https://ollama.com/download), then run `ollama --version`.

## Ollama is not running

Run `ollama serve`. If the desktop app already owns port 11434, use the app or quit it before starting the CLI service.

## Browser-origin or CORS error

Ollama requires browser-extension origins to be allowed. Quit an existing Ollama process, then
start the unpacked build with its exact extension origin:

```sh
npm run ollama:start
```

For a separately installed package, pass its ID after `--`. The exact manual form is:

```sh
OLLAMA_ORIGINS=chrome-extension://your-extension-id ollama serve
```

Replace `your-extension-id` with the ID shown on `chrome://extensions` or `brave://extensions`; do not use a wildcard origin. Restart Ollama after changing environment configuration.

## No model or selected model missing

Check `ollama list` and install the exact selected name, for example `ollama pull gemma3:4b`. Then open LocalLens Settings, select/type that name, save, and test.

## Extension cannot access a page

Chrome/Brave block extensions on internal URLs, extension stores, other extensions, local files, and some privileged pages. Open an ordinary HTTP(S) webpage.

## Blank extraction

Wait for client-rendered content to appear, then retry. Reader content inside closed shadow roots, cross-origin frames, images, or unloaded pagination is unavailable. Select visible text and use selection mode as a fallback.

## Very long page

LocalLens chunks sequentially and reports progress. Lower the maximum input only to reduce processing time; reaching that configured cap is disclosed in coverage. A model context error may require a smaller model-context workload.

## Slow CPU generation or out of memory

Use `gemma3:1b`, Quick mode, or a lower input limit. Close other memory-heavy apps. LocalLens intentionally avoids parallel model requests.

## Side panel unavailable

Use Chrome 114+ or a current Brave version. Click the toolbar icon. In Brave, ensure its sidebar/side-panel UI is enabled and select LocalLens. Reload the extension after rebuilding.

## Build failure

Confirm Node.js 20+, remove no user files, run `npm install`, then `npm run verify`. Review the first complete error rather than applying forced upgrades.

## Port conflict

Determine which local process owns 11434. Prefer stopping the unintended service. A custom Ollama port can be entered in Settings.

## Brave-specific behavior

Load the Chrome-compatible `dist` build at `brave://extensions`. Brave's panel affordance and toolbar visibility vary by version; pin LocalLens and use the sidebar selector if clicking the action does not visibly open it.
