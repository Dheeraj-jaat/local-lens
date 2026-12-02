import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { zipSync } from 'fflate';

const root = new URL('../', import.meta.url);
const dist = new URL('../dist/', import.meta.url);
const files = {};

async function collect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await collect(path);
    else files[relative(dist.pathname, path)] = new Uint8Array(await readFile(path));
  }
}

await collect(dist.pathname);
const output = new URL('../local-lens-1.0.0.zip', import.meta.url);
await writeFile(output, zipSync(files, { level: 9 }));
console.info(
  'Packaged ' + Object.keys(files).length + ' files at ' + relative(root.pathname, output.pathname),
);
