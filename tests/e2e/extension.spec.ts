import { test, expect, chromium, type BrowserContext } from '@playwright/test';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const candidates = [
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/brave-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];

let context: BrowserContext;
let profile: string;
let executablePath: string;

test.beforeAll(async () => {
  for (const candidate of candidates) {
    try {
      await access(candidate);
      executablePath = candidate;
      break;
    } catch {
      // Try the next supported Chromium browser.
    }
  }
  test.skip(!executablePath, 'No supported Chrome, Brave, or Chromium executable was found.');
  profile = await mkdtemp(join(tmpdir(), 'locallens-e2e-'));
  const extension = resolve('dist');
  context = await chromium.launchPersistentContext(profile, {
    executablePath,
    headless: true,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  });
});

test.afterAll(async () => {
  await context?.close();
  if (profile) await rm(profile, { recursive: true, force: true });
});

test('loads the production extension and exercises panel states', async () => {
  let worker = context.serviceWorkers()[0];
  worker ??= await context.waitForEvent('serviceworker', { timeout: 15_000 });
  const extensionId = new URL(worker.url()).host;
  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/sidepanel.html');

  await expect(page.getByRole('heading', { name: 'LocalLens' })).toBeVisible();
  await expect(page.getByText('Your page stays local')).toBeVisible();
  await page.getByRole('button', { name: 'Open settings' }).click();
  await expect(page.getByRole('heading', { name: 'Local model settings' })).toBeVisible();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await page.reload();
  await expect(page.getByText('gemma3:4b')).toBeVisible();

  await page.getByRole('button', { name: 'Summarize page' }).click();
  await expect(
    page.getByRole('strong').filter({
      hasText:
        /can summarize normal HTTP and HTTPS webpages only|do not allow extensions to read this internal page|does not currently have access to this tab/i,
    }),
  ).toBeVisible();
  await page.screenshot({ path: 'test-results/local-lens-panel.png', fullPage: true });
});
