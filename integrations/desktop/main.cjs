const { app, BrowserWindow, dialog, ipcMain, safeStorage, session, shell } = require('electron');
const { existsSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const port = Number(process.env.MOTION_DESKTOP_PORT || 3001);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid Motion desktop port.');
const origin = 'http://127.0.0.1:' + port;
const scannerPath = existsSync(join(__dirname, 'scan.js'))
  ? join(__dirname, 'scan.js')
  : join(__dirname, '..', 'companion', 'scan.js');
const scanner = readFileSync(scannerPath, 'utf8');
const options = { sandbox: true, contextIsolation: true, nodeIntegration: false };
const windowIcon = existsSync(join(__dirname, 'motion-icon.png'))
  ? join(__dirname, 'motion-icon.png')
  : join(__dirname, '..', '..', 'public', 'motion-icon.png');
let workspace;
let school;
let selection;
let loginWatcher;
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
  const workspaceMeta = join(__dirname, 'workspace.json');
  const checkout = existsSync(workspaceMeta)
    ? JSON.parse(readFileSync(workspaceMeta, 'utf8')).checkout
    : join(__dirname, '..', '..');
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
      let started = false;
      const issue = value => api('quiet/issue', watch.token, { issue: value });
      try {
        const term = await api('quiet/session', watch.token);
        if (term.status === 'stop') {
          watches.delete(watch.id);
          saveWatches();
          continue;
        }
        if (term.status !== 'ready') continue;
        started = true;
        const site = https(term.origin);
        window = new BrowserWindow({ show: false, webPreferences: { ...options, session: schoolSession } });
        window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        await window.loadURL(new URL(term.provider === 'brightspace' ? '/d2l/home' : '/', site).href);
        const loaded = new URL(window.webContents.getURL());
        if (loaded.origin !== site.origin || /\/(?:login|signin|sign-in)(?:[/.]|$)/i.test(loaded.pathname)) {
          await issue('sign-in');
          continue;
        }
        const catalog = await schoolScan('discover', term, window);
        if (catalog.origin !== term.origin || !catalog.account) {
          await issue('sign-in');
          continue;
        }
        if (catalog.account !== term.account) {
          await issue('different-account');
          continue;
        }
        const courses = catalog.courses.filter(course => term.courseIds.includes(course.id));
        if (!courses.length) {
          await issue('unavailable');
          continue;
        }
        const result = await schoolScan('scan', {
          session: term, catalog, courses, includeMaterials: watch.materials, includeGrades: watch.grades
        }, window);
        await api('quiet/complete', watch.token, result);
      } catch {
        if (started) await issue('unavailable').catch(() => {});
      }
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

  function stopLoginWatcher() {
    if (!loginWatcher) return;
    if (loginWatcher.timer) clearTimeout(loginWatcher.timer);
    if (loginWatcher.interval) clearInterval(loginWatcher.interval);
    if (loginWatcher.cleanup) loginWatcher.cleanup();
    loginWatcher = undefined;
  }

  function looksLikeSignInPage(parsed) {
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    if (/^(?:login|signin|sso|idp|auth|adfs|cas|sts|shibboleth|oauth|accounts)\./.test(host)) return true;
    if (/(?:microsoftonline\.com|okta\.com|duosecurity\.com|onelogin\.com|pingidentity\.com)$/.test(host)) return true;
    if (/\/(?:login|signin|sign-in|logon|adfs|idp|sso|cas\/login|saml|oauth|auth\/)/i.test(path)) return true;
    return false;
  }

  function startLoginWatcher(targetUrl, code) {
    stopLoginWatcher();
    if (!code || !school || school.isDestroyed()) return;
    const expectedOrigin = targetUrl.origin;
    const state = { code, expectedOrigin, busy: false, done: false, timer: undefined, interval: undefined, cleanup: undefined };
    loginWatcher = state;
    const probe = async () => {
      if (state.done || state.busy || loginWatcher !== state || !school || school.isDestroyed()) return;
      let current;
      try { current = https(school.webContents.getURL()); } catch { return; }
      if (current.origin !== expectedOrigin || looksLikeSignInPage(current)) return;
      state.busy = true;
      try {
        const term = await api('session', code);
        const catalog = await schoolScan('discover', term);
        if (state.done || loginWatcher !== state || !school || school.isDestroyed()) return;
        if (!catalog.courses?.length) return;
        if (https(school.webContents.getURL()).origin !== catalog.origin) return;
        if (['canvas', 'brightspace'].includes(term.provider) && !catalog.account && !catalog.courses.length) return;
        state.done = true;
        stopLoginWatcher();
        selection = { code, term, catalog };
        if (workspace && !workspace.isDestroyed()) {
          workspace.webContents.send('school:discovered', {
            code,
            catalog: {
              origin: catalog.origin,
              courses: catalog.courses,
              notice: catalog.notice,
              canWatch: !!catalog.account && safeStorage.isEncryptionAvailable() && ['canvas', 'brightspace'].includes(term.provider)
            }
          });
          workspace.focus();
        }
      } catch {
        // Still signing in or loading; wait for the next navigation/poll.
      } finally {
        state.busy = false;
      }
    };
    const scheduleProbe = () => {
      if (state.done || loginWatcher !== state) return;
      if (state.timer) clearTimeout(state.timer);
      state.timer = setTimeout(() => void probe(), 900);
    };
    const contents = school.webContents;
    contents.on('did-finish-load', scheduleProbe);
    contents.on('did-navigate-in-page', scheduleProbe);
    state.interval = setInterval(() => void probe(), 2600);
    state.interval.unref();
    state.cleanup = () => {
      if (!contents.isDestroyed()) {
        contents.removeListener('did-finish-load', scheduleProbe);
        contents.removeListener('did-navigate-in-page', scheduleProbe);
      }
    };
  }

  handler('school:open', async (value, code) => {
    const url = https(value);
    selection = undefined;
    stopLoginWatcher();
    if (!school || school.isDestroyed()) {
      school = new BrowserWindow({
        title: 'Motion · School sign-in', width: 1000, height: 760,
        icon: windowIcon, autoHideMenuBar: true,
        webPreferences: { ...options, session: schoolSession }
      });
      school.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      for (const name of ['will-navigate', 'will-redirect']) school.webContents.on(name, (event, target) => {
        if (!target.startsWith('https:')) event.preventDefault();
      });
      school.on('closed', () => { stopLoginWatcher(); school = undefined; selection = undefined; });
    }
    if (typeof code === 'string' && /^[A-Za-z0-9_-]{32}$/.test(code)) {
      startLoginWatcher(url, code);
    }
    await school.loadURL(url.href);
    school.show();
  });
  handler('school:discover', async code => {
    selection = undefined;
    stopLoginWatcher();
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
  handler('school:check', () => checkWatches(schoolSession));
  handler('workspace:window-command', command => {
    const contents = workspace.webContents;
    switch (command) {
      case 'larger': contents.setZoomFactor(Math.min(2, contents.zoomFactor + 0.1)); break;
      case 'smaller': contents.setZoomFactor(Math.max(0.6, contents.zoomFactor - 0.1)); break;
      case 'reset': contents.setZoomFactor(1); break;
      case 'fullscreen': workspace.setFullScreen(!workspace.isFullScreen()); break;
      default: throw new Error('Unknown window command.');
    }
  });

  workspace = new BrowserWindow({
    title: 'Motion', width: 1420, height: 940, show: false,
    icon: windowIcon, autoHideMenuBar: true,
    webPreferences: { ...options, preload: join(__dirname, 'preload.cjs') }
  });
  workspace.once('ready-to-show', () => {
    if (workspace && !workspace.isDestroyed()) {
      workspace.show();
      workspace.focus();
    }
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
