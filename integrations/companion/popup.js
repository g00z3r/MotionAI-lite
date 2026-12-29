const codeField = document.querySelector('#code');
const discoverButton = document.querySelector('#discover');
const scanButton = document.querySelector('#scan');
const picker = document.querySelector('#course-picker');
const choices = document.querySelector('#choices');
const status = document.querySelector('#status');
const quietOption = document.querySelector('#quiet-option');
const quiet = document.querySelector('#quiet');
const materialOption = document.querySelector('#material-option');
const materials = document.querySelector('#materials');
const gradeOption = document.querySelector('#grade-option');
const grades = document.querySelector('#grades');
let active;

function setStatus(message) {
  status.textContent = message;
}

async function motion(path, pairing, body) {
  const response = await fetch(`http://127.0.0.1:${pairing.port}/api/integrations/lms/${path}`, {
    method: 'POST', headers: { Authorization: `Bearer ${pairing.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}), signal: AbortSignal.timeout(15_000)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message ?? 'Motion did not accept this scan.');
  return result.data;
}

async function run(tabId, operation, payload) {
  const results = await chrome.scripting.executeScript({
    target: { tabId }, args: [operation, payload],
    func: (method, input) => globalThis.motionLms?.[method](input)
  });
  const result = results[0];
  if (result?.error) throw new Error(result.error);
  if (!result?.result) throw new Error('Open the same signed-in school tab and start again.');
  if (result.result.error) throw new Error(result.result.error);
  return result.result;
}

discoverButton.addEventListener('click', async () => {
  discoverButton.disabled = true;
  picker.hidden = true;
  scanButton.hidden = true;
  quietOption.hidden = materialOption.hidden = gradeOption.hidden = true;
  quiet.checked = materials.checked = grades.checked = false;
  active = undefined;
  try {
    const input = codeField.value.trim().match(/^(\d{1,5})\.([A-Za-z\d_-]{32})$/);
    const stored = (await chrome.storage.session.get('pairing')).pairing;
    const pairing = input ? { port: Number(input[1]), token: input[2] } : stored?.expires > Date.now() ? stored : undefined;
    if (!pairing || pairing.port < 1 || pairing.port > 65535) throw new Error('Start a connection in Motion, or use its manual link code.');
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url?.startsWith('https://')) throw new Error('Open the signed-in HTTPS school LMS tab first.');
    setStatus('Finding courses for your Motion semester…');
    const session = await motion('session', pairing);
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['scan.js'] });
    const catalog = await run(tab.id, 'discover', session);
    if (!catalog.courses.length) throw new Error('No courses found. Open the school’s courses or calendar page to try again.');
    active = { pairing, tabId: tab.id, session, catalog };
    document.querySelector('#semester').textContent = session.semester;
    choices.replaceChildren(...catalog.courses.map(course => {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.value = course.id;
      input.checked = course.inTerm;
      const text = document.createElement('span');
      text.textContent = course.name;
      if (!course.inTerm) {
        const note = document.createElement('small');
        note.textContent = course.otherTerm ? 'Different term' : 'Check which term this belongs to';
        text.append(note);
      }
      label.append(input, text);
      return label;
    }));
    setStatus(catalog.notice || 'Choose the courses to scan. Material links are optional.');
    picker.hidden = false;
    scanButton.hidden = false;
    quietOption.hidden = !catalog.account;
    materialOption.hidden = false;
    gradeOption.hidden = session.provider !== 'brightspace';
  } catch (error) {
    setStatus(error.message || 'Could not open the LMS. Check the school tab and link code.');
  } finally {
    discoverButton.disabled = false;
  }
});

scanButton.addEventListener('click', async () => {
  if (!active) return;
  const selected = [...choices.querySelectorAll('input:checked')].map(input => input.value);
  if (!selected.length || selected.length > 18) { setStatus('Choose between 1 and 18 courses.'); return; }
  scanButton.disabled = true;
  discoverButton.disabled = true;
  picker.disabled = true;
  try {
    const watch = quiet.checked && await chrome.permissions.request({ origins: [active.catalog.origin + '/*'] });
    setStatus(`Scanning ${selected.length} selected courses…`);
    const response = await run(active.tabId, 'scan', {
      session: active.session, catalog: active.catalog,
      includeMaterials: materials.checked,
      includeGrades: !gradeOption.hidden && grades.checked,
      courses: active.catalog.courses.filter(course => selected.includes(course.id))
    });
    setStatus('Sending the review to your local Motion app…');
    const accepted = await motion('complete', active.pairing, { ...response, watch });
    if (accepted.watch) {
      const prior = (await chrome.storage.local.get('watches')).watches ?? [];
      const list = prior.filter(item => item.port !== active.pairing.port || item.origin !== active.catalog.origin ||
        item.account !== active.catalog.account || item.term !== active.session.semester);
      list.push({ ...accepted.watch, port: active.pairing.port, origin: active.catalog.origin, account: active.catalog.account,
        term: active.session.semester, includeMaterials: materials.checked, includeGrades: !gradeOption.hidden && grades.checked });
      await chrome.storage.local.set({ watches: list.slice(-24) });
    }
    setStatus('Results are ready. Return to Motion to review and save them.');
    const handedOff = (await chrome.storage.session.get('pairing')).pairing;
    if (handedOff?.token === active.pairing.token) await chrome.storage.session.remove('pairing');
    codeField.value = '';
    scanButton.hidden = picker.hidden = quietOption.hidden = materialOption.hidden = gradeOption.hidden = true;
    active = undefined;
  } catch (error) {
    setStatus(error.message || 'Could not finish the scan. The school may need you to sign in.');
  } finally {
    scanButton.disabled = discoverButton.disabled = picker.disabled = false;
  }
});
