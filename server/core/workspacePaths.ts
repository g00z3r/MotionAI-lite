import { dirname, resolve, sep } from 'node:path';

export function profileConfig() {
  const realDb = resolve(process.env.DB_PATH || 'data/profile/db.json');
  const demoDb = resolve(process.env.MOTION_DEMO_DB_PATH || 'data/fall-2026-demo/db.json');
  return {
    realDb, realUploads: resolve(process.env.UPLOAD_DIR || dirname(realDb), process.env.UPLOAD_DIR ? '' : 'uploads'),
    demoDb, demoUploads: resolve(dirname(demoDb), 'uploads'),
    controlPath: process.env.NODE_ENV !== 'production' && process.env.MOTION_DEMO === '1'
      ? resolve(process.env.MOTION_CLOCK_PATH || dirname(demoDb), process.env.MOTION_CLOCK_PATH ? '' : 'clock.json') : undefined
  };
}

export function validateWorkspacePaths(realDb: string, realUploads: string, demoDb: string, demoUploads: string, controlPath: string) {
  const paths = [realDb, realUploads, demoDb, demoUploads, controlPath].map(path => process.platform === 'win32' ? path.toLowerCase() : path);
  if (paths.some((a, i) => paths.slice(i + 1).some(b => a === b || a.startsWith(b + sep) || b.startsWith(a + sep))))
    throw new Error('The real profile, demonstration profile, uploads, and clock need distinct paths.');
}
