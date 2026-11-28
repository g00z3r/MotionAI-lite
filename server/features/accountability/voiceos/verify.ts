// Developer C. Smoke-test script mirroring VoiceOS's verify.ts workflow (docs.voiceos.com/integrations/testing).
// Run with: npx tsx server/features/accountability/voiceos/verify.ts
// Speaks real MCP over stdio to server.ts, validates manifest parity, and runs safe read-only preview calls
// when the Motion API is running.
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const dir = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(await readFile(join(dir, 'voiceos.integration.json'), 'utf8'));
const preview = JSON.parse(await readFile(join(dir, 'voiceos.integration.preview.json'), 'utf8'));

function ok(label: string) { console.log(`✓ ${label}`); }
function fail(label: string): never { console.error(`✗ ${label}`); process.exit(1); }

if (manifest.schemaVersion !== 1) fail('manifest schemaVersion must be 1');
ok('manifest schema version is v1');
if (preview.schemaVersion !== 1) fail('preview fixture schemaVersion must be 1');
ok('preview fixture schema version is v1');

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['--import', 'tsx', join(dir, 'server.ts')],
  env: { ...process.env, MOTION_API_URL: process.env.MOTION_API_URL || 'http://127.0.0.1:3001' } as Record<string, string>
});
const client = new Client({ name: 'motion-verify', version: '0.1.0' });

try {
  await client.connect(transport);
  ok('MCP initialize handshake');

  const { tools } = await client.listTools();
  const serverNames = tools.map(t => t.name).sort();
  const manifestNames = (manifest.tools as { name: string }[]).map(t => t.name).sort();
  if (JSON.stringify(serverNames) !== JSON.stringify(manifestNames)) {
    fail(`tools mismatch — server: [${serverNames.join(', ')}], manifest: [${manifestNames.join(', ')}]`);
  }
  ok(`tools match voiceos.integration.json — ${serverNames.join(', ')}`);

  for (const t of tools) {
    if (!t.description || t.description.trim().length < 20) fail(`${t.name} needs a model-facing description`);
  }
  ok('every tool has a model-facing description');

  // Check if the Motion API is reachable before running live preview calls.
  const apiBase = (process.env.MOTION_API_URL || 'http://127.0.0.1:3001').replace(/\/+$/, '');
  const health = await fetch(`${apiBase}/api/health`, { signal: AbortSignal.timeout(2000) }).then(r => r.ok).catch(() => false);
  if (!health) {
    console.log(`! Motion API not running at ${apiBase} — skipping live preview tool calls. Start "npm run dev" to run them.`);
  } else {
    for (const [name, fixture] of Object.entries(preview.tools as Record<string, { args: Record<string, unknown> }>)) {
      const res = await client.callTool({ name, arguments: fixture.args });
      const content = res.content as { type: string; text?: string }[];
      const text = content.find(c => c.type === 'text')?.text;
      if (!text || res.isError) fail(`${name} preview call failed: ${text || 'no text'}`);
      ok(`${name} preview call returns text`);
      const parsed = JSON.parse(text) as { _voiceos_glance?: { blocks?: unknown[] } };
      const blocks = parsed._voiceos_glance?.blocks ?? [];
      if (blocks.length < 1 || blocks.length > 3) fail(`${name} glance blocks out of range (1-3): got ${blocks.length}`);
      ok(`${name} preview call returns ${blocks.length} glance block(s)`);
    }
  }
} finally {
  await client.close();
}
