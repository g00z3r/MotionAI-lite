import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const namePattern = /^[a-f0-9-]{36}\.bin$/;
const vaultPath = (storage: string) => join(dirname(storage), 'integration-vault');
export const hasConnectionVault = process.platform === 'win32';

function transform(body: Buffer, mode: 'Protect' | 'Unprotect') {
  const script = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$inputBytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
$outputBytes = [Security.Cryptography.ProtectedData]::${mode}($inputBytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Write([Convert]::ToBase64String($outputBytes))`;
  const command = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', command], {
      stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, signal: AbortSignal.timeout(8000)
    });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.once('error', reject);
    child.stdin.once('error', reject);
    child.once('close', code => {
      if (code !== 0) { reject(new Error('Windows credential protection is unavailable.')); return; }
      resolve(Buffer.from(Buffer.concat(chunks).toString('ascii'), 'base64'));
    });
    child.stdin.end(body.toString('base64'));
  });
}

export async function readVault(storage: string) {
  if (!hasConnectionVault) return [];
  const path = vaultPath(storage);
  const files = await readdir(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const values: unknown[] = [];
  for (const name of files.filter(file => namePattern.test(file)).slice(0, 100)) {
    const bytes = await transform(await readFile(join(path, name)), 'Unprotect');
    values.push(JSON.parse(bytes.toString('utf8')));
  }
  return values;
}

export async function writeVault(storage: string, id: string, value: unknown) {
  if (!hasConnectionVault) return;
  const path = vaultPath(storage);
  await mkdir(path, { recursive: true });
  const encrypted = await transform(Buffer.from(JSON.stringify(value), 'utf8'), 'Protect');
  const temporary = join(path, randomUUID() + '.tmp');
  try {
    await writeFile(temporary, encrypted, { flag: 'wx', mode: 0o600 });
    await rename(temporary, join(path, id + '.bin'));
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

export async function removeVault(storage: string, id: string) {
  if (hasConnectionVault) {
    await unlink(join(vaultPath(storage), id + '.bin')).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}
