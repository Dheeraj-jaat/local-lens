import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpenText,
  Check,
  Clipboard,
  LockKeyhole,
  RefreshCw,
  Settings as SettingsIcon,
  Square,
  WandSparkles,
  X,
} from 'lucide-react';
import { OllamaProvider, validateEndpoint } from '../providers/ollama';
import { LocalLensError, userMessage } from '../shared/errors';
import {
  DEFAULT_SETTINGS,
  extractResponseSchema,
  settingsSchema,
  summaryModes,
  type ExtractedDocument,
  type Settings,
  type SummaryMode,
  type SummaryResult,
} from '../shared/schemas';
import type { JobState } from '../shared/state';
import { loadSettings, resetSettings, saveSettings } from '../storage/settings';
import { summarizeDocument } from '../summarization/runner';

const modeLabels: Record<SummaryMode, string> = {
  quick: 'Quick',
  standard: 'Standard',
  detailed: 'Detailed',
  simple: 'Explain simply',
};

function unsupported(url?: string): boolean {
  return Boolean(url && !/^https?:/i.test(url));
}

function inaccessiblePageError(error: unknown): LocalLensError {
  const detail = error instanceof Error ? error.message : String(error);
  const internal = /(?:chrome|brave|edge|about|chrome-extension):\/\/|extensions gallery/i.test(
    detail,
  );
  return new LocalLensError(
    'unsupported_page',
    internal
      ? 'Chrome and Brave do not allow extensions to read this internal page. Open a normal webpage and try again.'
      : 'LocalLens does not currently have access to this tab. Keep the webpage active, click the LocalLens toolbar icon, then try again.',
    detail,
  );
}

function pageOriginPattern(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.origin + '/*' : undefined;
  } catch {
    return undefined;
  }
}

function diagnosticMessage(error: unknown, fallback: string): string {
  if (error instanceof LocalLensError)
    return [error.name + ' [' + error.code + ']: ' + error.message, error.diagnostic]
      .filter(Boolean)
      .join('\n');
  return error instanceof Error ? error.name + ': ' + error.message : fallback;
}

async function ensurePagePermission(url?: string): Promise<void> {
  const origin = pageOriginPattern(url);
  if (!origin) return;
  try {
    if (await chrome.permissions.contains({ origins: [origin] })) return;
    const approved = await chrome.permissions.request({ origins: [origin] });
    if (approved) return;
    throw new LocalLensError(
      'unsupported_page',
      'LocalLens needs permission to read this site. Keep the webpage active, try again, and approve the browser prompt.',
    );
  } catch (error) {
    if (error instanceof LocalLensError) throw error;
    throw new LocalLensError(
      'unsupported_page',
      'The browser could not grant access to this site. Keep the webpage active, click the LocalLens toolbar icon, then try again.',
      error instanceof Error ? error.message : String(error),
    );
  }
}

function comparableUrl(url: string): string {
  const parsed = new URL(url);
  parsed.hash = '';
  return parsed.href;
}

async function resolveActiveDocument(tabId: number, expectedUrl?: string): Promise<string> {
  let result: chrome.scripting.InjectionResult<string>[];
  try {
    result = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => location.href,
    });
  } catch (error) {
    throw inaccessiblePageError(error);
  }
  const document = result.find(
    (item) => item.frameId === 0 && item.documentId && typeof item.result === 'string',
  );
  if (!document?.documentId || !document.result)
    throw new LocalLensError(
      'unsupported_page',
      'LocalLens could not identify the active webpage. Keep it active and try again.',
    );
  if (expectedUrl && comparableUrl(document.result) !== comparableUrl(expectedUrl))
    throw new LocalLensError(
      'unsupported_page',
      'The active page changed while LocalLens was requesting access. Try again on the page you want to summarize.',
    );
  return document.documentId;
}

async function extractActiveTab(
  selectionOnly: boolean,
  maxChars: number,
): Promise<ExtractedDocument> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id)
    throw new LocalLensError(
      'unsupported_page',
      'LocalLens could not find an active browser tab. Open a webpage and try again.',
    );
  if (unsupported(tab.url))
    throw new LocalLensError(
      'unsupported_page',
      'LocalLens can summarize normal HTTP and HTTPS webpages only. Open a supported webpage and try again.',
    );
  let documentId: string;
  try {
    // Resolve the exact main-frame document before injection so a navigation
    // cannot switch the content being summarized midway through the request.
    documentId = await resolveActiveDocument(tab.id, tab.url);
  } catch (initialError) {
    if (!tab.url) throw initialError;
    await ensurePagePermission(tab.url);
    documentId = await resolveActiveDocument(tab.id, tab.url);
  }
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'LOCAL_LENS_PING' }, { documentId });
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, documentIds: [documentId] },
        files: ['content.js'],
      });
    } catch (error) {
      throw inaccessiblePageError(error);
    }
  }
  let raw: unknown;
  try {
    raw = await chrome.tabs.sendMessage(
      tab.id,
      {
        type: 'LOCAL_LENS_EXTRACT',
        selectionOnly,
        maxChars,
      },
      { documentId },
    );
  } catch (error) {
    throw inaccessiblePageError(error);
  }
  const parsed = extractResponseSchema.safeParse(raw);
  if (!parsed.success)
    throw new LocalLensError(
      'malformed_response',
      'The page extractor returned an invalid response.',
    );
  if (!parsed.data.ok)
    throw new LocalLensError(
      parsed.data.code === 'no_selection'
        ? 'no_selection'
        : parsed.data.code === 'unsupported_page'
          ? 'unsupported_page'
          : 'empty_content',
      parsed.data.message,
    );
  return parsed.data.document;
}

export function App() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [mode, setMode] = useState<SummaryMode>('standard');
  const [jobState, setJobState] = useState<JobState>('idle');
  const [status, setStatus] = useState('Ready — content is read only when you ask');
  const [connection, setConnection] = useState<'unknown' | 'connected' | 'offline'>('unknown');
  const [models, setModels] = useState<string[]>([]);
  const [document, setDocument] = useState<ExtractedDocument>();
  const [result, setResult] = useState<SummaryResult>();
  const [rawPreview, setRawPreview] = useState('');
  const [error, setError] = useState('');
  const [diagnostic, setDiagnostic] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sourceId, setSourceId] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [lastSelectionOnly, setLastSelectionOnly] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const lastStreamUpdate = useRef(0);
  const running = ['extracting', 'preparing', 'summarizing', 'aggregating'].includes(jobState);
  const provider = useMemo(
    () => new OllamaProvider(settings.baseUrl, settings.allowLan),
    [settings.baseUrl, settings.allowLan],
  );

  useEffect(() => {
    void loadSettings().then((value) => {
      try {
        validateEndpoint(value.baseUrl, value.allowLan);
        setSettings(value);
        setMode(value.defaultMode);
      } catch {
        void resetSettings();
        setSettings(DEFAULT_SETTINGS);
        setMode(DEFAULT_SETTINGS.defaultMode);
        setError('Unsafe or invalid saved settings were reset to local defaults.');
      }
    });
  }, []);

  async function testConnection() {
    setJobState('checking');
    setStatus('Checking local connection…');
    setError('');
    try {
      const state = await provider.testConnection();
      setModels(state.models.map((item) => item.name));
      const selectedAvailable = state.models.some((item) => item.name === settings.model);
      setConnection(state.models.length && selectedAvailable ? 'connected' : 'offline');
      setStatus(
        state.models.length && !selectedAvailable
          ? 'Selected model is not installed'
          : state.message,
      );
      if (!state.models.length)
        setError(
          'Ollama is running, but no compatible model was found. Install a model, then select it in LocalLens settings.',
        );
      else if (!selectedAvailable)
        setError(
          'The selected model is not installed. Choose one of the discovered models in Settings.',
        );
    } catch (caught) {
      setConnection('offline');
      setError(userMessage(caught, settings.baseUrl));
      setDiagnostic(diagnosticMessage(caught, 'Unknown connection error'));
      setStatus('Connection unavailable');
    } finally {
      setJobState('idle');
    }
  }

  async function run(selectionOnly: boolean) {
    if (running) return;
    const abort = new AbortController();
    controller.current = abort;
    setError('');
    setDiagnostic('');
    setResult(undefined);
    setRawPreview('');
    setLastSelectionOnly(selectionOnly);
    try {
      setJobState('extracting');
      setStatus(selectionOnly ? 'Reading selected text…' : 'Extracting page content…');
      const snapshot = await extractActiveTab(selectionOnly, settings.maxInputChars);
      setDocument(snapshot);
      const summary = await summarizeDocument({
        document: snapshot,
        provider,
        model: settings.model,
        mode,
        language: settings.language,
        temperature: settings.temperature,
        streaming: settings.streaming,
        signal: abort.signal,
        onProgress: (progress) => {
          setJobState(progress.phase);
          setStatus(progress.message);
        },
        onToken: (text) => {
          const now = Date.now();
          if (now - lastStreamUpdate.current >= 50) {
            lastStreamUpdate.current = now;
            setRawPreview(text);
          }
        },
      });
      setResult(summary);
      setConnection('connected');
      setJobState('completed');
      setStatus('Summary complete');
    } catch (caught) {
      const message = userMessage(caught, settings.baseUrl);
      const cancelled = abort.signal.aborted || /cancel/i.test(message);
      setJobState(cancelled ? 'cancelled' : 'error');
      setStatus(cancelled ? 'Generation cancelled' : 'Could not summarize');
      if (!cancelled) setError(message);
      setDiagnostic(diagnosticMessage(caught, 'Unknown error'));
    } finally {
      controller.current = null;
    }
  }

  async function persist(next: Settings) {
    const parsed = settingsSchema.safeParse(next);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid settings');
      return;
    }
    try {
      const endpoint = validateEndpoint(parsed.data.baseUrl, parsed.data.allowLan);
      const originPattern = endpoint.origin + '/*';
      const granted = await chrome.permissions.contains({ origins: [originPattern] });
      if (!granted) {
        const approved = await chrome.permissions.request({ origins: [originPattern] });
        if (!approved) {
          setError(
            'LocalLens needs access to this Ollama endpoint. Save again and approve the browser permission.',
          );
          return;
        }
      }
      await saveSettings(parsed.data);
      setSettings(parsed.data);
      setMode(parsed.data.defaultMode);
      setStatus('Settings saved');
      setSettingsOpen(false);
    } catch (caught) {
      setError(userMessage(caught));
    }
  }

  async function copySummary() {
    if (!result) return;
    const text = [
      result.overview,
      ...result.keyPoints.map(
        (point) => '• ' + point.text + ' [' + point.sourceSectionIds.join(', ') + ']',
      ),
      result.takeaway ? 'Takeaway: ' + result.takeaway : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  const source = document?.sections.find((section) => section.id === sourceId);

  return (
    <main className="app">
      <header className="topbar">
        <div className="brand">
          <div className="mark" aria-hidden="true">
            <BookOpenText size={19} />
          </div>
          <div>
            <h1>LocalLens</h1>
            <p>
              <LockKeyhole size={12} /> Local-only by default
            </p>
          </div>
        </div>
        <button
          className="icon-button"
          aria-label="Open settings"
          onClick={() => setSettingsOpen(true)}
        >
          <SettingsIcon size={19} />
        </button>
      </header>

      <section className="connection" aria-live="polite">
        <span className={'status-dot ' + connection} aria-hidden="true" />
        <div>
          <strong>
            {connection === 'connected'
              ? 'Ollama connected'
              : connection === 'offline'
                ? 'Ollama unavailable'
                : 'Connection not checked'}
          </strong>
          <span>{settings.model}</span>
        </div>
        <button onClick={() => void testConnection()} disabled={jobState === 'checking'}>
          {jobState === 'checking' ? 'Checking…' : 'Test'}
        </button>
      </section>

      <section className="controls" aria-labelledby="summary-controls">
        <label id="summary-controls" htmlFor="mode">
          Summary style
        </label>
        <select
          id="mode"
          value={mode}
          onChange={(event) => setMode(event.target.value as SummaryMode)}
          disabled={running}
        >
          {summaryModes.map((value) => (
            <option key={value} value={value}>
              {modeLabels[value]}
            </option>
          ))}
        </select>
        <button className="primary" onClick={() => void run(false)} disabled={running}>
          <WandSparkles size={17} /> Summarize page
        </button>
        <button className="secondary" onClick={() => void run(true)} disabled={running}>
          Summarize selection
        </button>
        {running && (
          <button className="danger" onClick={() => controller.current?.abort()}>
            <Square size={14} /> Cancel generation
          </button>
        )}
      </section>

      <div className={'progress ' + (running ? 'active' : '')} role="status" aria-live="polite">
        {running && <span className="spinner" aria-hidden="true" />}
        <span>{status}</span>
      </div>

      {error && (
        <section className="error" role="alert">
          <strong>{error}</strong>
          {diagnostic && (
            <details>
              <summary>Diagnostics</summary>
              <code>{diagnostic}</code>
            </details>
          )}
        </section>
      )}

      {!result && !running && !error && (
        <section className="empty">
          <div className="empty-icon">
            <LockKeyhole size={25} />
          </div>
          <h2>Your page stays local</h2>
          <p>
            Open an article and choose a summary action. LocalLens reads only the DOM content
            available in the current tab.
          </p>
        </section>
      )}

      {running && !result && (
        <section className="skeleton" aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
          {rawPreview && (
            <p className="stream-preview">
              Receiving structured summary… {rawPreview.length} characters
            </p>
          )}
        </section>
      )}

      {result && (
        <article className="summary">
          {result.validationWarning && (
            <section className="error" role="alert">
              <strong>{result.validationWarning}</strong>
              {result.unvalidatedOutput && (
                <pre className="unvalidated-output">{result.unvalidatedOutput}</pre>
              )}
            </section>
          )}
          <div className="summary-head">
            <div>
              <span className="eyebrow">Overview</span>
              <h2>{document?.title || 'Page summary'}</h2>
            </div>
            <div className="toolbar">
              <button
                className="icon-button"
                aria-label="Regenerate summary"
                onClick={() => void run(lastSelectionOnly)}
              >
                <RefreshCw size={17} />
              </button>
              <button
                className="icon-button"
                aria-label="Copy summary"
                onClick={() => void copySummary()}
              >
                {copied ? <Check size={17} /> : <Clipboard size={17} />}
              </button>
            </div>
          </div>
          <p className="overview">{result.overview}</p>
          <h3>Key points</h3>
          <ul className="points">
            {result.keyPoints.map((point, index) => (
              <li key={index}>
                <span>{point.text}</span>
                <div className="chips">
                  {point.sourceSectionIds.map((id) => (
                    <button key={id} onClick={() => setSourceId(id.replace(/-P\d+$/, ''))}>
                      {id}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
          {!!result.notableFacts.length && (
            <>
              <h3>Notable facts</h3>
              <dl className="facts">
                {result.notableFacts.map((fact, index) => (
                  <div key={index}>
                    <dt>{fact.label}</dt>
                    <dd>
                      {fact.value}{' '}
                      <span className="chips">
                        {fact.sourceSectionIds.map((id) => (
                          <button key={id} onClick={() => setSourceId(id.replace(/-P\d+$/, ''))}>
                            {id}
                          </button>
                        ))}
                      </span>
                    </dd>
                  </div>
                ))}
              </dl>
            </>
          )}
          {!!result.caveats.length && (
            <>
              <h3>Caveats</h3>
              <ul>
                {result.caveats.map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            </>
          )}
          {result.takeaway && (
            <aside className="takeaway">
              <strong>Takeaway</strong>
              <p>{result.takeaway}</p>
            </aside>
          )}
          <footer>
            {document?.wordCount.toLocaleString()} words extracted ·{' '}
            {result.coverage.sectionsProcessed}/{result.coverage.sectionsAvailable} local sections
            covered{result.coverage.truncated ? ' · configured input limit reached' : ''}
          </footer>
        </article>
      )}

      {settingsOpen && (
        <SettingsPanel
          settings={settings}
          models={models}
          onClose={() => setSettingsOpen(false)}
          onSave={(next) => void persist(next)}
          onReset={() =>
            void resetSettings().then((value) => {
              setSettings(value);
              setMode(value.defaultMode);
            })
          }
        />
      )}
      {source && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={() => setSourceId(undefined)}
        >
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="source-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <button
              className="icon-button close"
              aria-label="Close source"
              onClick={() => setSourceId(undefined)}
            >
              <X size={18} />
            </button>
            <span className="eyebrow">{source.id}</span>
            <h2 id="source-title">{source.heading ?? 'Source passage'}</h2>
            <p>{source.text}</p>
            <small>
              References show where the page stated a claim; they do not independently verify it.
            </small>
          </section>
        </div>
      )}
    </main>
  );
}

function SettingsPanel({
  settings,
  models,
  onClose,
  onSave,
  onReset,
}: {
  settings: Settings;
  models: string[];
  onClose: () => void;
  onSave: (settings: Settings) => void;
  onReset: () => void;
}) {
  const [draft, setDraft] = useState(settings);
  const local = (() => {
    try {
      return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(draft.baseUrl).hostname);
    } catch {
      return true;
    }
  })();
  return (
    <div className="modal-backdrop">
      <form
        className="settings-panel"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(draft);
        }}
      >
        <div className="panel-head">
          <div>
            <span className="eyebrow">Configuration</span>
            <h2>Local model settings</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Close settings"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>
        <label>
          Ollama base URL
          <input
            type="url"
            value={draft.baseUrl}
            onChange={(event) => setDraft({ ...draft, baseUrl: event.target.value })}
            required
          />
        </label>
        {!local && (
          <div className="warning">
            <strong>Network endpoint</strong>
            <p>
              Page content will be sent to that machine. LocalLens never permits public endpoints
              without this acknowledgement.
            </p>
            <label className="check">
              <input
                type="checkbox"
                checked={draft.allowLan}
                onChange={(event) => setDraft({ ...draft, allowLan: event.target.checked })}
              />{' '}
              I trust this private-network endpoint
            </label>
          </div>
        )}
        <label>
          Model
          <input
            list="models"
            value={draft.model}
            onChange={(event) => setDraft({ ...draft, model: event.target.value })}
          />
          <datalist id="models">
            {models.map((model) => (
              <option key={model} value={model} />
            ))}
          </datalist>
        </label>
        <label>
          Default style
          <select
            value={draft.defaultMode}
            onChange={(event) =>
              setDraft({ ...draft, defaultMode: event.target.value as SummaryMode })
            }
          >
            {summaryModes.map((value) => (
              <option key={value} value={value}>
                {modeLabels[value]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Output language
          <input
            value={draft.language}
            maxLength={80}
            onChange={(event) => setDraft({ ...draft, language: event.target.value })}
          />
        </label>
        <label>
          Maximum input characters
          <input
            type="number"
            min="4000"
            max="500000"
            step="1000"
            value={draft.maxInputChars}
            onChange={(event) => setDraft({ ...draft, maxInputChars: Number(event.target.value) })}
          />
        </label>
        <label>
          Temperature <output>{draft.temperature.toFixed(1)}</output>
          <input
            type="range"
            min="0"
            max="0.5"
            step="0.1"
            value={draft.temperature}
            onChange={(event) => setDraft({ ...draft, temperature: Number(event.target.value) })}
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.streaming}
            onChange={(event) => setDraft({ ...draft, streaming: event.target.checked })}
          />{' '}
          Stream output when supported
        </label>
        <div className="panel-actions">
          <button type="button" className="secondary" onClick={onReset}>
            Reset defaults
          </button>
          <button className="primary" type="submit">
            Save settings
          </button>
        </div>
      </form>
    </div>
  );
}
