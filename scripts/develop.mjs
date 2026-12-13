import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
async function free(port) {
  await new Promise((resolve, reject) => {
    const server = createServer(); server.once('error', () => reject(new Error(`Port ${port} is occupied; no second MotionAI writer was started.`)));
    server.listen(port, '127.0.0.1', () => server.close(resolve));
  });
}
await free(Number(process.env.PORT || 3001)); await free(5173);
const child = spawn(process.execPath, ['node_modules/concurrently/dist/bin/concurrently.js', '-k', '-n', 'api,web', 'tsx watch server/index.ts', 'vite --host 127.0.0.1 --strictPort'], { stdio: 'inherit', windowsHide: true });
child.on('exit', code => { process.exitCode = code || 0; });
