const { app, BrowserWindow, dialog, ipcMain, safeStorage, session, shell } = require('electron');
const { readFileSync, renameSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const port = Number(process.env.MOTION_DESKTOP_PORT || 3001);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid Motion desktop port.');
const origin = 'http://127.0.0.1:' + port;
const scanner = readFileSync(join(__dirname, 'scan.js'), 'utf8');
const options = { sandbox: true, contextIsolation: true, nodeIntegration: false };
let workspace;
let school;
let selection;
let watches = new Map();
let checking = false;
const watchFile = () => join(app.getPath('userData'), 'school-connections');

function saveWatches() {
  const path = watchFile();
  writeFileSync(path + '.tmp', safeStorage.encryptString(JSON.stringify([...watches.values()])));
  renameSync(path + '.tmp', path);
}

async function motionReady() {
  try {
    const health = await fetch(origin + '/api/health', { signal: AbortSignal.timeout(1200), redirect: 'error' });
    return health.ok && health.headers.has('X-Motion-Api-Version') && (await health.json()).ok === true;
  } catch { return false; }
}

async function ensureWorkspace() {
  if (await motionReady()) return;
  const { checkout } = JSON.parse(readFileSync(join(__dirname, 'workspace.json'), 'utf8'));
  const server = spawn(process.env.MOTION_NODE || 'node.exe', ['--env-file-if-exists=.env', '--import', 'tsx', 'server/index.ts'], {
    cwd: checkout, env: { ...process.env, PORT: String(port) }, detached: true, windowsHide: true, stdio: 'ignore'
  });
  let launchError;
  server.on('error', error => { launchError = error; });
  server.unref();
  for (let attempt = 0; attempt < 60; attempt++) {
    if (await motionReady()) return;
    if (launchError) throw new Error('Motion requires Node.js 22 on this PC to start its local server.');
    await delay(250);
  }
  throw new Error('Motion could not start its local server on port ' + port + '.');
}

function https(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Use an HTTPS school sign-in link.');
  return url;
}

function handler(name, run) {
  ipcMain.handle(name, (event, ...args) => {
    if (!workspace || event.sender !== workspace.webContents ||
        !event.senderFrame || new URL(event.senderFrame.url).origin !== origin ||
        event.senderFrame !== event.sender.mainFrame) throw new Error('Open this action in the Motion window.');
    return run(...args);
  });
}

async function api(route, code, body = {}) {
  if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(code)) throw new Error('Start a new school import.');
  const response = await fetch(origin + '/api/integrations/lms/' + route, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
    headers: { Authorization: 'Bearer ' + code, 'X-Motion-Desktop': 'school-import', 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message ?? 'Motion could not prepare the import.');
  return result.data;
}

async function schoolScan(method, input, window = school) {
  if (!window || window.isDestroyed()) throw new Error('Open the school window and sign in first.');
  const contents = window.webContents;
  const result = await contents.executeJavaScriptInIsolatedWorld(1001, [{
    code: scanner + '\n;globalThis.motionLms[' + JSON.stringify(method) + '](' + JSON.stringify(input) + ');'
  }]);
  if (!result || result.error) throw new Error(result?.error ?? 'The school page could not be read.');
  return result;
}

async function checkWatches(schoolSession) {
  if (checking || !watches.size) return;
  checking = true;
  try {
    for (const watch of watches.values()) {
      let window;
      try {
        const term = await api('quiet/session', watch.token);
        if (term.status === 'stop') {
          watches.delete(watch.id);
          saveWatches();
          continue;
        }
        if (term.status !== 'ready') continue;
        const site = https(term.origin);
        window = new BrowserWindow({ show: false, webPreferences: { ...options, session: schoolSession } });
        window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        await window.loadURL(new URL(term.provider === 'brightspace' ? '/d2l/home' : '/', site).href);
        if (new URL(window.webContents.getURL()).origin !== site.origin) continue;
        const catalog = await schoolScan('discover', term, window);
        if (catalog.origin !== term.origin || catalog.account !== term.account) continue;
        const courses = catalog.courses.filter(course => term.courseIds.includes(course.id));
        if (!courses.length) continue;
        const result = await schoolScan('scan', {
          session: term, catalog, courses, includeMaterials: watch.materials, includeGrades: watch.grades
        }, window);
        await api('quiet/complete', watch.token, result);
      } catch { /* Retry when the account is signed in and Motion is available. */ }
      finally { if (window && !window.isDestroyed()) window.destroy(); }
    }
  } finally { checking = false; }
}

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { workspace?.show(); workspace?.focus(); });
app.whenReady().then(async () => {
  await ensureWorkspace();
  const schoolSession = session.fromPartition('persist:motion-school');
  schoolSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  schoolSession.setPermissionCheckHandler(() => false);
  schoolSession.webRequest.onBeforeRequest((request, respond) => {
    respond({ cancel: request.url.startsWith('http:') });
  });
  if (safeStorage.isEncryptionAvailable()) {
    try { watches = new Map(JSON.parse(safeStorage.decryptString(readFileSync(watchFile()))).map(watch => [watch.id, watch])); }
    catch { /* No usable saved connections on this Windows account. */ }
    setInterval(() => void checkWatches(schoolSession), 60_000).unref();
    void checkWatches(schoolSession);
  }

  handler('school:open', async value => {
    const url = https(value);
    selection = undefined;
    if (!school || school.isDestroyed()) {
      school = new BrowserWindow({
        title: 'Motion · School sign-in', width: 1000, height: 760,
        webPreferences: { ...options, session: schoolSession }
      });
      school.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      for (const name of ['will-navigate', 'will-redirect']) school.webContents.on(name, (event, target) => {
        if (!target.startsWith('https:')) event.preventDefault();
      });
      school.on('closed', () => { school = undefined; selection = undefined; });
    }
    await school.loadURL(url.href);
    school.show();
  });
  handler('school:discover', async code => {
    selection = undefined;
    const term = await api('session', code);
    const catalog = await schoolScan('discover', term);
    if (!catalog.courses?.length) throw new Error('No courses found. Open your signed-in school course list and try again.');
    if (https(school.webContents.getURL()).origin !== catalog.origin) throw new Error('The school page changed during discovery.');
    selection = { code, term, catalog };
    workspace.focus();
    return { origin: catalog.origin, courses: catalog.courses, notice: catalog.notice,
      canWatch: !!catalog.account && safeStorage.isEncryptionAvailable() && ['canvas', 'brightspace'].includes(term.provider) };
  });
  handler('school:scan', async (ids, materials, grades, watch) => {
    const current = selection;
    if (!current || !Array.isArray(ids) || !ids.length || ids.length > 18 || new Set(ids).size !== ids.length)
      throw new Error('Choose between 1 and 18 courses.');
    const { code, term, catalog } = current;
    const courses = catalog.courses.filter(course => ids.includes(course.id));
    if (courses.length !== ids.length || !school || https(school.webContents.getURL()).origin !== catalog.origin)
      throw new Error('Return to the school course list and find courses again.');
    const result = await schoolScan('scan', {
      session: term, catalog, courses, includeMaterials: materials === true,
      includeGrades: grades === true && term.provider === 'brightspace'
    });
    if (selection !== current || result.origin !== catalog.origin) throw new Error('The school page changed during the scan.');
    const accepted = await api('complete', code, { ...result, watch: watch === true && safeStorage.isEncryptionAvailable() });
    if (accepted.watch) {
      watches.set(accepted.watch.id, { ...accepted.watch, materials: materials === true, grades: grades === true });
      saveWatches();
    }
    selection = undefined;
    school.hide();
  });
  handler('provider:consent', async value => {
    const url = https(value);
    if (!['https://accounts.google.com', 'https://login.microsoftonline.com'].includes(url.origin))
      throw new Error('Unexpected account sign-in page.');
    await shell.openExternal(url.href);
  });

  workspace = new BrowserWindow({
    title: 'Motion', width: 1420, height: 940,
    webPreferences: { ...options, preload: join(__dirname, 'preload.cjs') }
  });
  workspace.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault();
  });
  workspace.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:')) void shell.openExternal(https(url).href).catch(() => {});
    return { action: 'deny' };
  });
  workspace.on('closed', () => app.quit());
  await workspace.loadURL(origin);
}).catch(error => {
  dialog.showErrorBox('Motion could not open', error.message);
  app.quit();
});
