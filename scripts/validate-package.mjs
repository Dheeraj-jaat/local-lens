import { access, readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

const dist = new URL('../dist/', import.meta.url);
await access(new URL('sidepanel.html', dist));
await access(new URL('sidepanel.js', dist));
await access(new URL('content.js', dist));
await access(new URL('background.js', dist));
const manifest = JSON.parse(await readFile(new URL('manifest.json', dist), 'utf8'));
const expected = ['scripting', 'sidePanel', 'storage'];
const expectedHosts = ['http://*/*', 'https://*/*'];
if (manifest.manifest_version !== 3) throw new Error('Manifest V3 is required.');
if (JSON.stringify([...manifest.permissions].sort()) !== JSON.stringify(expected.sort()))
  throw new Error('Unexpected manifest permissions.');
if (
  JSON.stringify([...(manifest.host_permissions ?? [])].sort()) !==
  JSON.stringify(expectedHosts.sort())
)
  throw new Error('Unexpected persistent host permissions.');
if (manifest.optional_host_permissions?.length)
  throw new Error('Unexpected optional host permissions.');
if (
  manifest.content_security_policy?.extension_pages !==
  "script-src 'self'; object-src 'none'; base-uri 'none';"
)
  throw new Error('Strict extension CSP is missing.');
for (const forbiddenKey of [
  'content_scripts',
  'externally_connectable',
  'web_accessible_resources',
])
  if (forbiddenKey in manifest) throw new Error('Unexpected manifest capability: ' + forbiddenKey);

const forbidden = [];
let bytes = 0;
async function inspect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await inspect(path);
    else {
      bytes += (await stat(path)).size;
      if (/\.map$|(^|\/)(tests?|fixtures?|node_modules)(\/|$)/i.test(path)) forbidden.push(path);
    }
  }
}
await inspect(dist.pathname);
if (forbidden.length) throw new Error('Forbidden package files: ' + forbidden.join(', '));
if ((await readFile(new URL('content.js', dist), 'utf8')).startsWith('import'))
  throw new Error('Injected content script must be standalone.');
console.info(
  'Validated Manifest V3 package: ' +
    (bytes / 1024).toFixed(1) +
    ' KiB, no maps/tests/model files.',
);
