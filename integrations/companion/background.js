let checking = false;

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type !== 'motion-lms-handoff' || !sender.url || sender.frameId !== 0) return;
  const url = new URL(sender.url);
  const expires = Date.parse(message.expiresAt);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    Number(url.port || 80) !== message.port || !/^[A-Za-z\d_-]{32}$/.test(message.token ?? '') ||
    !Number.isFinite(expires) || expires <= Date.now() || expires > Date.now() + 21 * 60_000) return;
  chrome.storage.session.set({ pairing: { port: message.port, token: message.token, expires } })
    .then(() => respond(true), () => respond(false));
  return true;
});

async function waitForSchoolTab(tabId, origin) {
  for (let attempt = 0; attempt < 24; attempt++) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete') return tab.url && new URL(tab.url).origin === origin;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  return false;
}

async function motion(path, watch, body = {}) {
  const response = await fetch(`http://127.0.0.1:${watch.port}/api/integrations/lms/quiet/${path}`, {
    method: 'POST', headers: { Authorization: `Bearer ${watch.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(12_000)
  });
  if (!response.ok) return;
  return (await response.json()).data;
}

async function scanQuietly(watch) {
  const allowed = await chrome.permissions.contains({ origins: [watch.origin + '/*'] });
  if (!allowed) return true;
  const session = await motion('session', watch);
  if (!session) return true;
  if (session.status === 'stop') return false;
  if (session.status !== 'ready') return true;
  const [existing] = await chrome.tabs.query({ url: watch.origin + '/*' });
  const created = existing?.id ? undefined : await chrome.tabs.create({
    active: false, url: watch.origin + (session.provider === 'brightspace' ? '/d2l/home' : '/')
  });
  const tabId = existing?.id ?? created?.id;
  if (tabId === undefined) return true;
  try {
    if (created && !await waitForSchoolTab(tabId, watch.origin)) return true;
    await chrome.scripting.executeScript({ target: { tabId }, files: ['scan.js'] });
    const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId }, args: [session, !!watch.includeMaterials, !!watch.includeGrades],
    func: async (input, includeMaterials, includeGrades) => {
      const catalog = await globalThis.motionLms.discover(input);
      if (catalog.origin !== input.origin || catalog.account !== input.account) return null;
      const courses = catalog.courses.filter(course => input.courseIds.includes(course.id));
      return courses.length ? globalThis.motionLms.scan({ session: input, catalog, courses, includeMaterials, includeGrades }) : null;
    }
  });
    if (result && !result.error) await motion('complete', watch, result);
  } finally {
    if (created) {
      const current = await chrome.tabs.get(tabId).catch(() => undefined);
      if (current && !current.active) await chrome.tabs.remove(tabId).catch(() => {});
    }
  }
  return true;
}

async function check() {
  if (checking) return;
  checking = true;
  try {
    const watches = (await chrome.storage.local.get('watches')).watches ?? [];
    const obsolete = [];
    for (const watch of watches) {
      try { if (!await scanQuietly(watch)) obsolete.push(watch.id); }
      catch { /* Wait for the existing school tab and local Motion process. */ }
    }
    if (obsolete.length) {
      const current = (await chrome.storage.local.get('watches')).watches ?? [];
      await chrome.storage.local.set({ watches: current.filter(watch => !obsolete.includes(watch.id)) });
    }
  } finally { checking = false; }
}

function schedule() {
  void chrome.alarms.get('motion-check-courses').then(alarm => {
    if (!alarm) return chrome.alarms.create('motion-check-courses', { periodInMinutes: 1 });
  });
}

schedule();
chrome.runtime.onStartup.addListener(schedule);
chrome.runtime.onInstalled.addListener(schedule);
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'motion-check-courses') void check(); });
