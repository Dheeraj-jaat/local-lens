import { chromium } from '@playwright/test';
import { resolve } from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';

const args = process.argv.slice(2);
const headed = args.includes('--headed');
const keepOpen = args.includes('--keep-open');
const positional = args.filter((argument) => !argument.startsWith('--'));
const profile = positional[0];
const targetUrl = positional[1] ?? 'https://search.brave.com/search?q=money+on+wiki&source=web';

if (!profile) {
  console.error(
    'Usage: node scripts/live-sidepanel-smoke.mjs <profile> [url] [--headed] [--keep-open]',
  );
  process.exit(1);
}

const context = await chromium.launchPersistentContext(profile, {
  executablePath: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  headless: !headed,
  args: ['--disable-extensions-except=' + resolve('dist'), '--load-extension=' + resolve('dist')],
});

try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const extensionId = new URL(worker.url()).host;
  const site = await context.newPage();
  await site.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  const controller = await context.newPage();
  await controller.goto('chrome-extension://' + extensionId + '/sidepanel.html');
  const cdp = await context.newCDPSession(controller);
  const before = await cdp.send('Target.getTargets');
  const beforeIds = new Set(before.targetInfos.map((target) => target.targetId));
  const browserWindow = await controller.evaluate('chrome.windows.getCurrent()');
  await cdp.send('Runtime.evaluate', {
    expression: 'chrome.sidePanel.open({windowId:' + browserWindow.id + '})',
    awaitPromise: true,
    userGesture: true,
  });
  await controller.waitForTimeout(500);
  const after = await cdp.send('Target.getTargets');
  const panelTarget = after.targetInfos.find(
    (target) =>
      !beforeIds.has(target.targetId) &&
      target.type === 'page' &&
      target.url === 'chrome-extension://' + extensionId + '/sidepanel.html',
  );
  if (!panelTarget) throw new Error('Native side-panel target was not created.');
  const attached = await cdp.send('Target.attachToTarget', {
    targetId: panelTarget.targetId,
    flatten: false,
  });
  let commandId = 0;
  const pending = new Map();
  cdp.on('Target.receivedMessageFromTarget', (event) => {
    if (event.sessionId !== attached.sessionId) return;
    const message = JSON.parse(event.message);
    pending.get(message.id)?.(message);
  });
  const send = async (method, params = {}) => {
    const id = ++commandId;
    const response = new Promise((resolveResponse, reject) => {
      const timer = setTimeout(() => reject(new Error(method + ' timed out')), 15_000);
      pending.set(id, (message) => {
        clearTimeout(timer);
        pending.delete(id);
        if (message.error) reject(new Error(message.error.message));
        else resolveResponse(message.result);
      });
    });
    await cdp.send('Target.sendMessageToTarget', {
      sessionId: attached.sessionId,
      message: JSON.stringify({ id, method, params }),
    });
    return response;
  };
  const evaluate = async (expression, userGesture = false) => {
    const result = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture,
    });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  };
  const readBody = () => evaluate('document.body?.innerText ?? ""');
  const waitForText = async (pattern, timeoutMs) => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const text = await readBody();
      if (pattern.test(text)) return text;
      await new Promise((resolveWait) => setTimeout(resolveWait, 250));
    }
    throw new Error('Timed out waiting for ' + pattern);
  };

  await send('Runtime.enable');
  await waitForText(/LocalLens/, 10_000);
  await site.bringToFront();
  await evaluate(
    '[...document.querySelectorAll("button")].find((button) => button.textContent.trim() === "Test").click()',
  );
  await waitForText(/Ollama connected/, 15_000);
  await evaluate(
    'document.querySelector("#mode").value="simple";document.querySelector("#mode").dispatchEvent(new Event("change",{bubbles:true}))',
  );
  await evaluate(
    '[...document.querySelectorAll("button")].find((button) => button.textContent.includes("Summarize page")).click()',
    true,
  );
  const body = await waitForText(/Summary complete|Could not summarize/, 360_000);
  if (body.includes('Could not summarize'))
    await evaluate(
      '[...document.querySelectorAll("details")].forEach((details) => { details.open = true; })',
    );
  const finalBody = await readBody();
  const permissions = await controller.evaluate('chrome.permissions.getAll()');
  console.log(
    JSON.stringify(
      {
        extensionId,
        targetUrl,
        permissions,
        outcome: finalBody.includes('Summary complete') ? 'complete' : 'error',
        panelText: finalBody,
      },
      null,
      2,
    ),
  );
  if (!finalBody.includes('Summary complete')) process.exitCode = 2;
  if (keepOpen) {
    console.log('Brave will remain open for inspection. Stop this process to close it.');
    await new Promise(() => {});
  }
} finally {
  await context.close();
}
