# Manual Release Checklist

Use only public or synthetic test pages.

- Run `npm run verify` and `npm run package`.
- Load `dist` in current Chrome and Brave; confirm manifest and icons appear.
- Click the toolbar icon and confirm the side panel opens at narrow and wide widths.
- Confirm keyboard focus, visible focus rings, dark mode, and reduced motion.
- With Ollama stopped, **Test** shows an actionable local connection error without a stack trace.
- Start Ollama with its extension origin allowed; confirm installed models appear and the selected model is accurately reported.
- Summarize a normal article and a Wikipedia page; inspect each cited source chip.
- Select text and confirm selection-only output; with no selection, confirm no full-page fallback occurs.
- Summarize a long fixture; observe sequential progress and final aggregation.
- Cancel during streaming; confirm work stops and can be restarted.
- Regenerate and copy; confirm both actions work and the copy confirmation is announced visually.
- Save settings, close/reopen the panel, and confirm persistence. Reset defaults.
- Enter a private LAN endpoint; confirm the warning acknowledgement is required.
- Try a public endpoint and confirm it is rejected.
- Try `chrome://settings` / `brave://settings` and an extension store page; confirm the unsupported-page explanation.
- Close or navigate the source tab after extraction and confirm no content from another tab is mixed in.
- Inspect DevTools network activity: only the configured Ollama origin is contacted.
- Inspect extension storage: no page bodies or summaries.
- Inspect `local-lens-1.0.0.zip`: no maps, tests, fixtures, logs, model files, or secrets.

Record browser versions and distinguish manual checks from automated results in the release handoff.

## Automation boundary

The Playwright smoke test launches the real unpacked build in an installed Chrome, Brave, or Chromium browser, opens its packaged panel, verifies settings persistence, and exercises the protected internal-page error. `scripts/live-sidepanel-smoke.mjs` drives Chromium's native side-panel target against a real permitted website and local Ollama. DOM extraction is also covered with browser-DOM fixtures, and the complete extraction-to-stream-to-render flow is covered by the UI integration test.

With Ollama running through `npm run ollama:start`, exercise the native panel against a public page in a disposable browser profile:

```sh
node scripts/live-sidepanel-smoke.mjs "$(mktemp -d /tmp/locallens-live.XXXXXX)" https://example.com
```

Add `--headed --keep-open` to leave a visible Brave window open for inspection.
