import './config.js';
import { ATTENDANCE_PATH, PORTAL, validTerm } from './policy.mjs';
import { readProfile } from './profile.mjs';
import { readAbsences } from './absences.mjs';

const LOGIN = 'https://my.amrita.edu/index/login';
const MYAMRITA = new URL(LOGIN).origin;
const CONSENT_URL = chrome.runtime.getURL('consent.html');
const PROFILE_PATH = '/client/profile';
const ABSENCES_PATH = '/client/absent-report';
const allowed = new Set(globalThis.AUMS_UI_ORIGINS);
const failure = (code, error) => ({ success: false, code, error });
const pending = (stage) => ({ success: true, pending: true, stage });
const getJob = async () => (await chrome.storage.session.get('job')).job;
const setJob = (job) => chrome.storage.session.set({ job });
let queue = Promise.resolve();
function serial(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}
const parseUrl = (url) => { try { return new URL(url); } catch { return null; } };
const isOwned = (job, sender, origin) => job?.owner === sender.tab?.id && job?.origin === origin;

// Serialized into the isolated world. Never reads the identity provider DOM.
function readAttendance(term) {
  if (location.origin !== 'https://students.amrita.edu' || location.pathname !== '/client/class-attendance') return { code: 'CHECK_SIGN_IN' };
  const id = term;
  const doc = document;
  const select = doc.querySelectorAll('select[name="academic_term_id"]');
  const table = doc.querySelectorAll('table#home_tab');
  if (select.length !== 1 || table.length !== 1) return { code: 'FORMAT' };
  const clean = (value) => value.replace(/\s+/g, ' ').trim();
  const terms = [...select[0].options].filter(o => /^\d{1,16}$/.test(o.value) && clean(o.textContent));
  const selected = terms.filter(o => o.hasAttribute('selected'));
  if (selected.length !== 1 || new Set(terms.map(o => o.value)).size !== terms.length) return { code: 'FORMAT' };
  const selectedTermId = selected[0].value;
  if (id && selectedTermId !== id) return { code: 'TERM_MISMATCH' };
  const rows = [...table[0].rows];
  const columns = [...(rows.shift()?.cells ?? [])].map(cell => clean(cell.textContent).toLowerCase());
  if (columns.join('|') !== 'sl no|class name|course|faculty|total|present|duty leave|absent|percentage|medical') return { code: 'FORMAT' };
  const lines = (cell) => {
    const copy = cell.cloneNode(true);
    for (const br of copy.querySelectorAll('br')) br.replaceWith('\n');
    return copy.textContent.split('\n').map(clean).filter(Boolean);
  };
  const count = (value) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
  const seen = new Set(), subjects = [];
  for (const row of rows) {
    const cells = [...row.cells];
    const values = cells.map(cell => clean(cell.textContent));
    if (rows.length === 1 && cells.length === 1 && cells[0].colSpan === 10 && /^no (?:attendance |class )?(?:records?|data)(?: found| available)?[.!]?$/i.test(values[0])) continue;
    if (cells.length !== 10) return { code: 'FORMAT' };
    const className = values[1];
    const [courseCode, ...name] = lines(cells[2]);
    if (!className || !courseCode || !name.length || seen.has(className)) return { code: 'FORMAT' };
    seen.add(className);
    const value = Number(values[8].replace(/%$/, ''));
    subjects.push({ courseId: className, className, courseCode, name: name.join(' '), faculty: lines(cells[3]),
      totalClasses: count(values[4]), attendedClasses: count(values[5]), dutyLeave: count(values[6]), absent: count(values[7]),
      attendance: /^\d+(?:\.\d+)?\s*%?$/.test(values[8]) && value <= 100 ? value : null,
      medicalLeave: count(values[9]) });
  }
  return { success: true, terms: terms.map(o => ({ id: o.value, name: clean(o.textContent) })), selectedTermId, subjects, updatedAt: new Date().toISOString() };
}


function followStudentPortalLink() {
  if (location.origin !== 'https://my.amrita.edu' || location.pathname === '/index/login') return false;
  const link = [...document.querySelectorAll('a[href]')].find((element) => {
    try {
      const url = new URL(element.href);
      return url.origin === 'https://students.amrita.edu' && !url.username && !url.password &&
        /student\s*portal/i.test(`${element.textContent} ${element.getAttribute('aria-label') ?? ''} ${element.title}`);
    } catch { return false; }
  });
  if (!link) return false;
  // Use the actual university link. Don't extract or pass its URL to AUMS UI.
  link.target = '_self';
  link.click();
  return true;
}

async function finish(job, result, close = true) {
  await setJob({ owner: job.owner, origin: job.origin, phase: 'done', expires: Date.now() + 60_000, result });
  if (result.success && job.signedIn) await chrome.tabs.update(job.owner, { active: true }).catch(() => {});
  if (close && job.tabId != null) await chrome.tabs.remove(job.tabId).catch(() => {});
}

async function probe(job) {
  const route = job.resource === 'profile' ? PROFILE_PATH : job.resource === 'absences' ? ABSENCES_PATH : ATTENDANCE_PATH;
  const attendance = new URL(route, PORTAL);
  if (job.term !== undefined) attendance.searchParams.set('academic_term_id', job.term);
  const tab = await chrome.tabs.create({ active: false, url: 'about:blank', windowId: job.windowId, openerTabId: job.owner });
  job = { ...job, tabId: tab.id, phase: 'probe', started: Date.now(), expires: Date.now() + 25_000 };
  await setJob(job);
  await chrome.tabs.update(tab.id, { url: attendance.href });
  return pending('checking');
}

async function requireSignIn(job) {
  if (!job.interactive || job.signedIn) {
    return finish(job, failure('SIGN_IN_REQUIRED', 'Your MyAmrita session needs attention. Select Connect MyAmrita to sign in again.'));
  }
  await setJob({ ...job, phase: 'auth', signedIn: true, expires: Date.now() + 7 * 60_000 });
  await chrome.tabs.update(job.tabId, { url: LOGIN, active: true });
}

async function onPortalLoad(tabId, tab) {
  const job = await getJob();
  if (!job || job.expires < Date.now() || job.phase === 'done' || job.phase === 'consent') return;
  const url = parseUrl(tab.url);
  const child = job.phase === 'auth' && tab.openerTabId === job.tabId && url?.origin === PORTAL;
  if (job.tabId !== tabId && !child) return;
  if (job.resource === 'absences' && url?.origin === PORTAL && url.pathname === ABSENCES_PATH) {
    const [{ result } = {}] = await chrome.scripting.executeScript({ target: { tabId }, func: readAbsences, args: [job.term] }).catch(() => []);
    return finish(job, result?.success ? result : failure('PORTAL_FORMAT', 'The official absent report could not be read for this term.'));
  }
  if (job.resource === 'profile' && url?.origin === PORTAL && url.pathname === PROFILE_PATH) {
    const [{ result } = {}] = await chrome.scripting.executeScript({ target: { tabId }, func: readProfile }).catch(() => []);
    return finish(job, result?.success ? result : failure('PORTAL_FORMAT', 'The official profile opened, but its academic details could not be read.'));
  }
  if (url?.origin === PORTAL && url.pathname === ATTENDANCE_PATH) {
    const [{ result } = {}] = await chrome.scripting.executeScript({ target: { tabId }, func: readAttendance, args: [job.term ?? null] }).catch(() => []);
    if (result?.success) return finish({ ...job, tabId }, result);
    if (result?.code === 'TERM_MISMATCH') return finish({ ...job, tabId }, failure('TERM_MISMATCH', 'The portal did not return the selected term.'));
    return finish({ ...job, tabId }, failure('PORTAL_FORMAT', 'The Student Portal opened, but attendance could not be read. Try again or check the official portal.'));
  }
  if (job.phase === 'probe' && url?.href !== 'about:blank') return requireSignIn(job);
  if (job.phase === 'auth' && url?.origin === PORTAL && url.pathname.startsWith('/client/')) {
    await setJob({ ...job, tabId, phase: 'probe', expires: Date.now() + 25_000 });
    await chrome.tabs.update(tabId, { url: `${PORTAL}${ATTENDANCE_PATH}` });
  } else if (job.phase === 'auth' && url?.origin === MYAMRITA) {
    await chrome.scripting.executeScript({ target: { tabId }, func: followStudentPortalLink }).catch(() => {});
  }
}

chrome.tabs.onUpdated.addListener((tabId, changes, tab) => {
  const origin = parseUrl(tab.url)?.origin;
  if (changes.status === 'complete' && (origin === PORTAL || origin === MYAMRITA)) {
    void serial(() => onPortalLoad(tabId, tab)).catch(() => {});
  }
});
chrome.tabs.onRemoved.addListener((tabId) => {
  void serial(async () => {
    const job = await getJob();
    if (job?.owner === tabId) {
      await chrome.storage.session.remove('job');
      if (['probe', 'consent'].includes(job.phase)) await chrome.tabs.remove(job.tabId).catch(() => {});
    } else if (job?.tabId === tabId && job.phase !== 'done') {
      await finish(job, failure('CANCELLED', 'Connection cancelled. Select Connect MyAmrita to retry.'), false);
    }
  }).catch(() => {});
});

async function handle(message, sender) {
  const action = message?.action;
  const job = await getJob();
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || sender.tab?.id == null) return failure('NOT_AUTHORIZED', 'Unrecognized connector request.');
  if (sender.url === CONSENT_URL) {
    if (job?.phase !== 'consent' || job.tabId !== sender.tab.id || Date.now() > job.expires) return failure('EXPIRED', 'Start again from AUMS UI.');
    if (action === 'consent-info') return { success: true, origin: job.origin, resource: job.resource };
    if (action !== 'consent') return failure('INVALID_REQUEST', 'Invalid consent request.');
    if (message.allow !== true) {
      await finish(job, failure('CANCELLED', 'Attendance sharing was not allowed.'), false);
      return { success: true };
    }
    await chrome.storage.local.set(job.resource === 'profile' ? { profileOrigin: job.origin } : { consentOrigin: job.origin });
    await probe(job);
    return { success: true };
  }
  const origin = parseUrl(sender.url)?.origin;
  if (!allowed.has(origin) || origin !== sender.origin) return failure('NOT_AUTHORIZED', 'This AUMS UI site is not authorized.');
  const { consentOrigin, profileOrigin } = await chrome.storage.local.get(['consentOrigin', 'profileOrigin']);
  const consent = consentOrigin === origin;
  if (action === 'status') return { success: true, consent };
  if (action === 'progress') {
    if (!isOwned(job, sender, origin)) return failure('CANCELLED', 'Connection ended. Try again.');
    if (job.expires < Date.now()) {
      await chrome.storage.session.remove('job');
      if (job.phase === 'probe') await chrome.tabs.remove(job.tabId).catch(() => {});
      return failure('TIMEOUT', 'The portal did not finish connecting. Try again.');
    }
    if (job.phase === 'done') {
      if (job.result?.profile) await chrome.storage.session.remove('job');
      return job.result;
    }
    if (job.phase === 'probe' && Date.now() - job.started > 4_000) {
      const tab = await chrome.tabs.get(job.tabId).catch(() => null);
      if (tab?.status === 'complete' && !tab.url) {
        await requireSignIn(job);
        const updated = await getJob();
        return updated?.phase === 'done' ? updated.result : pending('sign-in');
      }
    }
    return pending(job.phase === 'auth' ? 'sign-in' : job.phase === 'consent' ? 'consent' : 'checking');
  }
  if (action === 'disconnect') {
    const revoked = [...(consent ? ['consentOrigin'] : []), ...(profileOrigin === origin ? ['profileOrigin'] : [])];
    if (revoked.length) await chrome.storage.local.remove(revoked);
    if (job?.origin === origin) {
      await chrome.storage.session.remove('job');
      if (['probe', 'consent'].includes(job.phase)) await chrome.tabs.remove(job.tabId).catch(() => {});
    }
    return { success: true };
  }
  if (!['connect', 'attendance', 'profile', 'absences'].includes(action)) return failure('INVALID_REQUEST', 'Invalid connector request.');
  if ((message.term !== undefined || action === 'absences') && !validTerm(message.term)) return failure('INVALID_TERM', 'Invalid academic term.');
  if (job && job.phase !== 'done' && job.expires >= Date.now()) {
    if (isOwned(job, sender, origin) && job.resource === action && job.term === message.term) return pending(job.phase === 'auth' ? 'sign-in' : job.phase === 'consent' ? 'consent' : 'checking');
    return failure('BUSY', 'MyAmrita is connecting in another tab. Finish there and retry.');
  }
  const next = { owner: sender.tab.id, windowId: sender.tab.windowId, origin, interactive: action === 'connect', resource: action, term: message.term };
  if (!consent || (action === 'profile' && profileOrigin !== origin)) {
    if (!next.interactive && !(action === 'profile' && consent)) return failure('SIGN_IN_REQUIRED', 'Select Connect MyAmrita to allow attendance sharing.');
    const tab = await chrome.tabs.create({ url: CONSENT_URL, active: true, windowId: next.windowId, openerTabId: next.owner });
    await setJob({ ...next, tabId: tab.id, phase: 'consent', expires: Date.now() + 7 * 60_000 });
    return pending('consent');
  }
  return probe(next);
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  serial(() => handle(message, sender)).then(respond, () => respond(failure('UNAVAILABLE', 'MyAmrita could not be reached. Try again.')));
  return true;
});