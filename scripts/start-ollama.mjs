import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

function unpackedExtensionId(path) {
  return createHash('sha256')
    .update(path)
    .digest('hex')
    .slice(0, 32)
    .replace(/[0-9a-f]/g, (digit) => String.fromCharCode(97 + Number.parseInt(digit, 16)));
}

const distPath = fileURLToPath(new URL('../dist', import.meta.url));
const extensionId = process.argv[2] ?? unpackedExtensionId(distPath);

if (!/^[a-p]{32}$/.test(extensionId)) {
  console.error('Expected a 32-character Chromium extension ID containing only a-p.');
  process.exit(1);
}

const origin = 'chrome-extension://' + extensionId;
console.log('Starting loopback Ollama with LocalLens origin allowed: ' + origin);

const child = spawn('ollama', ['serve'], {
  env: { ...process.env, OLLAMA_ORIGINS: origin },
  stdio: 'inherit',
});

child.on('error', (error) => {
  console.error('Could not start Ollama: ' + error.message);
  process.exitCode = 1;
});
child.on('exit', (code) => {
  process.exitCode = code ?? 1;
});
