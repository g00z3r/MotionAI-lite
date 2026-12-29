import { cp, mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') throw new Error('Build Motion.exe on Windows.');

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const runtime = require('electron');
const output = join(root, 'data', 'desktop-builds', new Date().toISOString().replaceAll(':', '-'));
await mkdir(output, { recursive: true });
await cp(dirname(runtime), output, { recursive: true });
const app = join(output, 'resources', 'app');
await mkdir(app, { recursive: true });
for (const name of ['main.cjs', 'preload.cjs']) await cp(join(root, 'integrations', 'desktop', name), join(app, name));
await cp(join(root, 'integrations', 'companion', 'scan.js'), join(app, 'scan.js'));
await cp(join(root, 'public', 'motion-icon.png'), join(app, 'motion-icon.png'));
await writeFile(join(app, 'package.json'), JSON.stringify({ name: 'motion-desktop', main: 'main.cjs' }));
await writeFile(join(app, 'workspace.json'), JSON.stringify({ checkout: root }));
await rename(join(output, 'electron.exe'), join(output, 'Motion.exe'));
console.log(join(output, 'Motion.exe'));
