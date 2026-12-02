import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../../src/sidepanel/App';
import type { ExtractResponse } from '../../src/shared/schemas';

const extracted: ExtractResponse = {
  ok: true,
  document: {
    url: 'https://example.test/article',
    title: 'Synthetic article',
    selectionUsed: false,
    sections: [
      {
        id: 'S1',
        heading: 'Result',
        text: 'The controlled study enrolled 240 people in 2024.',
        order: 0,
      },
    ],
    characterCount: 52,
    wordCount: 9,
    extractionMethod: 'semantic',
    truncated: false,
  },
};

const summary = JSON.stringify({
  overview: 'The source describes a controlled study.',
  keyPoints: [{ text: 'The study enrolled 240 people in 2024.', sourceSectionIds: ['S1'] }],
  notableFacts: [{ label: 'Enrollment', value: '240 people', sourceSectionIds: ['S1'] }],
  caveats: ['The source does not state the outcome.'],
  takeaway: 'The available passage describes study enrollment.',
  coverage: { sectionsProcessed: 1, sectionsAvailable: 1, truncated: false },
});

describe('side-panel integration', () => {
  beforeEach(() => {
    const chromeMock = {
      storage: {
        local: {
          get: vi.fn().mockResolvedValue({}),
          set: vi.fn().mockResolvedValue(undefined),
        },
      },
      tabs: {
        query: vi.fn().mockResolvedValue([{ id: 7, url: 'https://example.test/article' }]),
        sendMessage: vi.fn((_tabId: number, message: { type: string }) =>
          Promise.resolve(message.type === 'LOCAL_LENS_EXTRACT' ? extracted : { ready: true }),
        ),
      },
      scripting: {
        executeScript: vi.fn().mockImplementation((injection: { func?: unknown }) =>
          Promise.resolve(
            injection.func
              ? [
                  {
                    documentId: 'document-1',
                    frameId: 0,
                    result: 'https://example.test/article',
                  },
                ]
              : [{ documentId: 'document-1', frameId: 0 }],
          ),
        ),
      },
      permissions: {
        contains: vi.fn().mockResolvedValue(true),
        request: vi.fn().mockResolvedValue(true),
      },
    };
    Object.assign(globalThis, { chrome: chromeMock });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => {
        const stream = new ReadableStream({
          start(controller) {
            const midpoint = Math.floor(summary.length / 2);
            controller.enqueue(
              new TextEncoder().encode(
                JSON.stringify({ response: summary.slice(0, midpoint), done: false }) + '\n',
              ),
            );
            controller.enqueue(
              new TextEncoder().encode(
                JSON.stringify({ response: summary.slice(midpoint), done: true }) + '\n',
              ),
            );
            controller.close();
          },
        });
        return Promise.resolve(new Response(stream, { status: 200 }));
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders a validated summary from mocked Ollama streaming output', async () => {
    render(<App />);
    await screen.findByText('Your page stays local');
    fireEvent.click(screen.getByRole('button', { name: 'Summarize page' }));
    await expect
      .poll(() => screen.queryByText('The source describes a controlled study.'))
      .toBeTruthy();
    expect(screen.getByText('240 people')).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'S1' })[0]).toBeVisible();
    fireEvent.click(screen.getAllByRole('button', { name: 'S1' })[0]!);
    await waitFor(() =>
      expect(screen.getByText(/controlled study enrolled 240 people/i)).toBeVisible(),
    );
  });

  it('extracts a normal active tab when Chromium omits its URL', async () => {
    vi.mocked(chrome.tabs.query).mockResolvedValueOnce([{ id: 7 }] as never);
    vi.mocked(chrome.tabs.sendMessage)
      .mockRejectedValueOnce(new Error('Receiving end does not exist'))
      .mockResolvedValueOnce(extracted as never);
    render(<App />);
    await screen.findByText('Your page stays local');
    fireEvent.click(screen.getByRole('button', { name: 'Summarize page' }));
    await screen.findByText('The source describes a controlled study.');
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith({
      target: { tabId: 7, documentIds: ['document-1'] },
      files: ['content.js'],
    });
  });

  it('requests only the active site origin and then summarizes it', async () => {
    vi.mocked(chrome.tabs.query).mockResolvedValueOnce([
      { id: 7, url: 'https://en.wikipedia.org/wiki/Wiki' },
    ] as never);
    vi.mocked(chrome.permissions.contains).mockResolvedValueOnce(false as never);
    vi.mocked(chrome.permissions.request).mockResolvedValueOnce(true as never);
    vi.mocked(chrome.scripting.executeScript)
      .mockRejectedValueOnce(new Error('Cannot access contents of the page'))
      .mockResolvedValueOnce([
        {
          documentId: 'document-1',
          frameId: 0,
          result: 'https://en.wikipedia.org/wiki/Wiki',
        },
      ] as never);
    render(<App />);
    await screen.findByText('Your page stays local');
    fireEvent.click(screen.getByRole('button', { name: 'Summarize page' }));
    await screen.findByText('The source describes a controlled study.');
    expect(chrome.permissions.request).toHaveBeenCalledWith({
      origins: ['https://en.wikipedia.org/*'],
    });
  });

  it('does not inject into a site when its origin permission is denied', async () => {
    vi.mocked(chrome.tabs.query).mockResolvedValueOnce([
      { id: 7, url: 'https://en.wikipedia.org/wiki/Wiki' },
    ] as never);
    vi.mocked(chrome.permissions.contains).mockResolvedValueOnce(false as never);
    vi.mocked(chrome.permissions.request).mockResolvedValueOnce(false as never);
    vi.mocked(chrome.scripting.executeScript).mockRejectedValueOnce(
      new Error('Cannot access contents of the page'),
    );
    render(<App />);
    await screen.findByText('Your page stays local');
    fireEvent.click(screen.getByRole('button', { name: 'Summarize page' }));
    expect(
      (await screen.findAllByText(/needs permission to read this site/i)).length,
    ).toBeGreaterThan(0);
    expect(chrome.scripting.executeScript).toHaveBeenCalledTimes(1);
    expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
  });

  it('uses an activeTab grant without requesting persistent site permission', async () => {
    render(<App />);
    await screen.findByText('Your page stays local');
    fireEvent.click(screen.getByRole('button', { name: 'Summarize page' }));
    await screen.findByText('The source describes a controlled study.');
    expect(chrome.permissions.contains).not.toHaveBeenCalled();
    expect(chrome.permissions.request).not.toHaveBeenCalled();
  });

  it('reports browser permission API failures with an actionable message', async () => {
    vi.mocked(chrome.scripting.executeScript).mockRejectedValueOnce(
      new Error('Cannot access contents of the page'),
    );
    vi.mocked(chrome.permissions.contains).mockRejectedValueOnce(
      new Error('This function must be called during a user gesture'),
    );
    render(<App />);
    await screen.findByText('Your page stays local');
    fireEvent.click(screen.getByRole('button', { name: 'Summarize page' }));
    expect(
      (await screen.findAllByText(/browser could not grant access to this site/i)).length,
    ).toBeGreaterThan(0);
  });

  it('aborts if the active document navigates while site access is being granted', async () => {
    vi.mocked(chrome.tabs.query).mockResolvedValueOnce([
      { id: 7, url: 'https://en.wikipedia.org/wiki/Wiki' },
    ] as never);
    vi.mocked(chrome.permissions.contains).mockResolvedValueOnce(false as never);
    vi.mocked(chrome.permissions.request).mockResolvedValueOnce(true as never);
    vi.mocked(chrome.scripting.executeScript)
      .mockRejectedValueOnce(new Error('Cannot access contents of the page'))
      .mockResolvedValueOnce([
        {
          documentId: 'replacement-document',
          frameId: 0,
          result: 'https://example.test/replacement',
        },
      ] as never);
    render(<App />);
    await screen.findByText('Your page stays local');
    fireEvent.click(screen.getByRole('button', { name: 'Summarize page' }));
    expect(
      (await screen.findAllByText(/active page changed while LocalLens was requesting access/i))
        .length,
    ).toBeGreaterThan(0);
    expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
  });

  it('reports a missing activeTab grant accurately instead of calling it an internal page', async () => {
    vi.mocked(chrome.tabs.query).mockResolvedValueOnce([{ id: 7 }] as never);
    vi.mocked(chrome.scripting.executeScript).mockRejectedValueOnce(
      new Error('Cannot access contents of the page. Extension manifest must request permission.'),
    );
    render(<App />);
    await screen.findByText('Your page stays local');
    fireEvent.click(screen.getByRole('button', { name: 'Summarize page' }));
    expect(
      (await screen.findAllByText(/does not currently have access to this tab/i)).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/internal page/i)).not.toBeInTheDocument();
  });

  it('rejects a public endpoint before requesting browser permission', async () => {
    render(<App />);
    await screen.findByText('Your page stays local');
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    fireEvent.change(screen.getByLabelText('Ollama base URL'), {
      target: { value: 'https://10.evil.example:11434' },
    });
    fireEvent.click(screen.getByLabelText('I trust this private-network endpoint'));
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await screen.findByText(/Public endpoints are blocked/i);
    expect(chrome.permissions.request).not.toHaveBeenCalled();
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  it('resets an unsafe endpoint found in persisted settings', async () => {
    vi.mocked(chrome.storage.local.get).mockResolvedValueOnce({
      localLensSettings: {
        baseUrl: 'https://public.example',
        model: 'hostile-model',
        defaultMode: 'standard',
        language: 'English',
        maxInputChars: 80_000,
        temperature: 0.1,
        streaming: true,
        allowLan: true,
      },
    } as never);
    render(<App />);
    await screen.findByText(/Unsafe or invalid saved settings were reset/i);
    expect(screen.getByText('gemma3:4b')).toBeVisible();
    expect(chrome.storage.local.set).toHaveBeenCalled();
  });
});
