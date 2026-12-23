/**
 * Hosted MyAmrita connection manager.
 *
 * Authentication happens on the official MyAmrita/Microsoft sign-in pages in
 * the student's own browser. A one-click bookmarklet transfers the resulting
 * Student Portal session cookie directly to this backend; no password, keyboard
 * input, screen frames, or MFA approval pass through AUMS_UI. That session is
 * encrypted at rest with AES-256-GCM and restored into isolated contexts for
 * lightweight report requests. Raw cookie values are never logged or returned
 * to the browser application.
 *
 * `playwright` is imported lazily so the normal AUMS HTTP path does not load it.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMyAmritaAttendance } from '../parsers/myAmritaAttendance.js';
import { parseMyAmritaProfile } from '../parsers/myAmritaProfileServer.js';
import { parseMyAmritaAbsences } from '../parsers/myAmritaAbsencesServer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORTAL = 'https://students.amrita.edu';
const ATTENDANCE_URL = `${PORTAL}/client/class-attendance`;
const PROFILE_URL = `${PORTAL}/client/profile`;
const ABSENCES_URL = `${PORTAL}/client/absent-report`;

const STORE_DIR = process.env.MYAMRITA_SESSION_DIR || path.join(__dirname, '..', 'myamrita_sessions');
const SESSION_TTL_MS = (() => {
  const days = Number(process.env.MYAMRITA_SESSION_TTL_DAYS);
  return Number.isFinite(days) && days > 0 ? days * 24 * 60 * 60 * 1000 : 30 * 24 * 60 * 60 * 1000;
})();
// "Keep me signed in" off: the browser keeps the opaque token only for this
// browser session, and the server copy expires sooner as well.
const SESSION_ONLY_TTL_MS = Math.min(SESSION_TTL_MS, 24 * 60 * 60 * 1000);
const REPORT_TIMEOUT_MS = 20_000;
const REPORT_BROWSER_IDLE_MS = 2 * 60 * 1000;
const MAX_AUTH_ATTEMPTS = (() => {
  const n = Number(process.env.MYAMRITA_MAX_AUTH_ATTEMPTS);
  return Number.isFinite(n) && n > 0 ? Math.min(10, Math.max(1, Math.floor(n))) : 3;
})();
const TERM_ID = /^\d{1,16}$/;

// ---------------------------------------------------------------------------
// Error helpers
// ---------------------------------------------------------------------------

function serviceError(code, message, status) {
  return Object.assign(new Error(message), { code, status, isMyAmritaError: true });
}

export function isMyAmritaError(error) {
  return !!(error && error.isMyAmritaError);
}

export function isValidMyAmritaTerm(value) {
  return typeof value === 'string' && TERM_ID.test(value);
}

function friendlyReportError(code) {
  switch (code) {
    case 'MYAMRITA_SESSION_EXPIRED': return 'Your MyAmrita session expired. Reconnect to refresh this report.';
    case 'MYAMRITA_TERM_MISMATCH': return 'MyAmrita did not return the selected academic term.';
    case 'MYAMRITA_TIMEOUT': return 'MyAmrita took too long to respond.';
    case 'MYAMRITA_UNAVAILABLE': return 'MyAmrita is temporarily unavailable.';
    case 'MYAMRITA_ATTENDANCE_FORMAT':
    case 'MYAMRITA_PROFILE_FORMAT':
    case 'MYAMRITA_ABSENCES_FORMAT':
    case 'MYAMRITA_ABSENCES_TERM_MISMATCH':
      return 'MyAmrita returned an unexpected report format.';
    default: return 'This report could not be refreshed.';
  }
}

// ---------------------------------------------------------------------------
// Encryption at rest
// ---------------------------------------------------------------------------

let cachedEncryptionKey = null;

function getEncryptionKey() {
  if (cachedEncryptionKey) return cachedEncryptionKey;
  const envKey = process.env.MYAMRITA_SESSION_KEY;
  if (envKey) {
    cachedEncryptionKey = crypto.createHash('sha256').update(envKey).digest();
    return cachedEncryptionKey;
  }
  // Persist a generated key alongside the session files (gitignored) so
  // encrypted sessions survive local server restarts without an env secret.
  try {
    fs.mkdirSync(STORE_DIR, { recursive: true, mode: 0o700 });
    const keyPath = path.join(STORE_DIR, 'key');
    try {
      fs.writeFileSync(keyPath, crypto.randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    const raw = fs.readFileSync(keyPath, 'utf8').trim();
    if (!/^[a-f0-9]{64}$/i.test(raw)) throw new Error('Invalid MyAmrita key file');
    cachedEncryptionKey = Buffer.from(raw, 'hex');
  } catch {
    // Last resort for an unwritable directory: ephemeral key in memory.
    cachedEncryptionKey = crypto.randomBytes(32);
    console.warn('[MYAMRITA] Session key storage unavailable — sessions will not survive a restart.');
  }
  return cachedEncryptionKey;
}

function encryptJson(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64');
}

function decryptJson(value) {
  const data = Buffer.from(value, 'base64');
  const iv = data.subarray(0, 12);
  const tag = data.subarray(12, 28);
  const encrypted = data.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(), iv);
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8'));
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function newSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

// ---------------------------------------------------------------------------
// Session records
// ---------------------------------------------------------------------------

const sessions = new Map(); // sha256(token) -> session (with decrypted storageState in memory)

function createSessionRecord(storageState, remember) {
  const token = newSessionToken();
  const now = Date.now();
  const persisted = !!remember;
  return {
    token,
    hash: hashToken(token),
    storageState,
    remember: persisted,
    createdAt: now,
    expiresAt: now + (persisted ? SESSION_TTL_MS : SESSION_ONLY_TTL_MS),
    needsReconnect: false,
    terms: [],
    selectedTermId: null,
    profile: null,
    attendanceByTerm: {},
    absencesByTerm: {},
    lastSuccessfulRefresh: null,
    reportStatus: {},
    queue: Promise.resolve(),
  };
}

function serializeSession(session) {
  return {
    storageState: session.storageState,
    remember: session.remember,
    createdAt: session.createdAt,
    expiresAt: session.expiresAt,
    needsReconnect: session.needsReconnect,
    terms: session.terms,
    selectedTermId: session.selectedTermId,
    profile: session.profile,
    attendanceByTerm: session.attendanceByTerm,
    absencesByTerm: session.absencesByTerm,
    lastSuccessfulRefresh: session.lastSuccessfulRefresh,
    reportStatus: session.reportStatus,
  };
}

async function persistSession(session) {
  try {
    await fsp.mkdir(STORE_DIR, { recursive: true, mode: 0o700 });
    const file = path.join(STORE_DIR, `${session.hash}.json`);
    const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    const body = JSON.stringify({ v: 1, expiresAt: session.expiresAt, payload: encryptJson(serializeSession(session)) });
    try {
      await fsp.writeFile(temp, body, { mode: 0o600 });
      await fsp.rename(temp, file);
    } catch (error) {
      await fsp.rm(temp, { force: true }).catch(() => {});
      throw error;
    }
  } catch (error) {
    console.warn(`[MYAMRITA] Could not persist session: ${error?.code || error?.name || 'error'}`);
  }
}

async function loadSessionFromDisk(hash) {
  if (!/^[a-f0-9]{64}$/.test(hash)) return null;
  const file = path.join(STORE_DIR, `${hash}.json`);
  let raw;
  try {
    raw = await fsp.readFile(file, 'utf8');
  } catch {
    return null;
  }
  try {
    const envelope = JSON.parse(raw);
    if (!envelope || envelope.v !== 1 || typeof envelope.payload !== 'string') throw new Error('bad envelope');
    if (typeof envelope.expiresAt === 'number' && envelope.expiresAt <= Date.now()) {
      await fsp.rm(file, { force: true }).catch(() => {});
      return null;
    }
    const data = decryptJson(envelope.payload);
    if (!data || typeof data !== 'object' || !data.storageState || !Array.isArray(data.storageState.cookies)) throw new Error('bad session');
    const session = {
      token: null,
      hash,
      storageState: data.storageState,
      remember: !!data.remember,
      createdAt: Number(data.createdAt) || Date.now(),
      expiresAt: Number(data.expiresAt) || Date.now() + SESSION_TTL_MS,
      needsReconnect: !!data.needsReconnect,
      terms: Array.isArray(data.terms) ? data.terms.filter((t) => t && TERM_ID.test(t.id) && typeof t.name === 'string') : [],
      selectedTermId: isValidMyAmritaTerm(data.selectedTermId) ? data.selectedTermId : null,
      profile: data.profile && typeof data.profile === 'object' ? data.profile : null,
      attendanceByTerm: data.attendanceByTerm && typeof data.attendanceByTerm === 'object' ? data.attendanceByTerm : {},
      absencesByTerm: data.absencesByTerm && typeof data.absencesByTerm === 'object' ? data.absencesByTerm : {},
      lastSuccessfulRefresh: typeof data.lastSuccessfulRefresh === 'string' ? data.lastSuccessfulRefresh : null,
      reportStatus: data.reportStatus && typeof data.reportStatus === 'object' ? data.reportStatus : {},
      queue: Promise.resolve(),
    };
    if (session.expiresAt <= Date.now()) {
      await fsp.rm(file, { force: true }).catch(() => {});
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

async function resolveSession(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
  const hash = hashToken(token);
  let session = sessions.get(hash);
  if (!session) {
    session = await loadSessionFromDisk(hash);
    if (!session) return null;
    sessions.set(hash, session);
  }
  if (session.expiresAt <= Date.now()) {
    sessions.delete(hash);
    await fsp.rm(path.join(STORE_DIR, `${hash}.json`), { force: true }).catch(() => {});
    return null;
  }
  return session;
}

function queueSession(session, operation) {
  const run = session.queue.then(operation, operation);
  session.queue = run.catch(() => {});
  return run;
}

function buildConnectionPayload(session, { cached, reportErrors = {}, selectedTermId } = {}) {
  const termId = selectedTermId !== undefined ? selectedTermId : session.selectedTermId;
  const attendance = termId ? session.attendanceByTerm[termId] : null;
  const absences = termId ? session.absencesByTerm[termId] : null;
  const profileRecord = session.profile;
  const updatedAt = {
    attendance: attendance?.updatedAt ?? null,
    profile: profileRecord?.updatedAt ?? null,
    absences: absences?.updatedAt ?? null,
  };
  let profile = null;
  if (profileRecord) {
    const { updatedAt: _ignored, ...fields } = profileRecord;
    profile = fields;
  }
  return {
    success: true,
    connected: true,
    remember: !!session.remember,
    needsReconnect: !!session.needsReconnect,
    terms: session.terms,
    selectedTermId: termId || null,
    profile,
    attendance: attendance ? { subjects: attendance.subjects } : null,
    absences: absences ? { absences: absences.absences } : null,
    updatedAt,
    lastSuccessfulRefresh: session.lastSuccessfulRefresh,
    cached: !!cached,
    reportErrors,
  };
}

// ---------------------------------------------------------------------------
// Browser management
// ---------------------------------------------------------------------------

let reportBrowser = null;
let reportBrowserPromise = null;
let reportBrowserIdleTimer = null;
let activeReportContexts = 0;

async function loadChromium() {
  const mod = await import('playwright');
  return mod.chromium;
}

function browserCandidates() {
  const prefer = process.env.MYAMRITA_BROWSER_CHANNEL;
  const list = prefer ? [prefer, 'msedge', 'chrome', undefined] : ['msedge', 'chrome', undefined];
  return list.filter((value, index) => list.indexOf(value) === index);
}

async function launchBrowser({ headless }) {
  const chromium = await loadChromium();
  let lastError = null;
  for (const channel of browserCandidates()) {
    try {
      return await chromium.launch({
        ...(channel ? { channel } : {}),
        headless,
        chromiumSandbox: true,
        acceptDownloads: false,
      });
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('No browser runtime available');
}

function scheduleReportBrowserClose() {
  if (activeReportContexts > 0) return;
  if (reportBrowserIdleTimer) clearTimeout(reportBrowserIdleTimer);
  const browser = reportBrowser;
  if (!browser) return;
  reportBrowserIdleTimer = setTimeout(() => {
    reportBrowserIdleTimer = null;
    if (activeReportContexts === 0 && reportBrowser === browser) {
      reportBrowser = null;
      reportBrowserPromise = null;
      browser.close().catch(() => {});
    }
  }, REPORT_BROWSER_IDLE_MS);
  reportBrowserIdleTimer.unref?.();
}

async function getReportBrowser() {
  if (reportBrowserIdleTimer) {
    clearTimeout(reportBrowserIdleTimer);
    reportBrowserIdleTimer = null;
  }
  if (reportBrowser && reportBrowser.isConnected()) return reportBrowser;
  if (reportBrowserPromise) {
    try {
      const browser = await reportBrowserPromise;
      if (browser.isConnected()) return browser;
    } catch { /* retry below */ }
    reportBrowserPromise = null;
  }
  const pending = launchBrowser({ headless: true }).then((browser) => {
    browser.on('disconnected', () => {
      if (reportBrowser === browser) {
        reportBrowser = null;
        reportBrowserPromise = null;
        if (reportBrowserIdleTimer) {
          clearTimeout(reportBrowserIdleTimer);
          reportBrowserIdleTimer = null;
        }
      }
    });
    reportBrowser = browser;
    return browser;
  }).catch((error) => {
    reportBrowserPromise = null;
    throw error;
  });
  reportBrowserPromise = pending;
  return pending;
}

// ---------------------------------------------------------------------------
// Connection attempts (official MyAmrita/Microsoft browser sign-in)
// ---------------------------------------------------------------------------

const PORTAL_ATTENDANCE_URL = `${PORTAL}/client/class-attendance`;
const AUTH_STATUS_HEARTBEAT_MS = 15_000;
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const IMPORT_COOKIE_LIMIT = 16 * 1024;

const authAttempts = new Map(); // authId -> op

function buildAuthStatus(op) {
  if (op.phase === 'complete') {
    return { phase: 'complete', sessionId: op.result.sessionId, data: op.result.data };
  }
  if (op.done) {
    return { phase: op.phase, code: op.code, error: op.error };
  }
  return { phase: op.phase };
}

function emitAuthStatus(op) {
  if (op.statusClients.size === 0) return;
  const status = buildAuthStatus(op);
  const terminal = op.done || op.phase === 'complete' || op.phase === 'failed' || op.phase === 'timeout' || op.phase === 'cancelled';
  const payload = `data: ${JSON.stringify(status)}\n\n`;
  for (const client of [...op.statusClients]) {
    try {
      if (!client.writableEnded) {
        client.write(payload);
        if (terminal) client.end();
      }
    } catch { /* disconnected */ }
    if (terminal) op.statusClients.delete(client);
  }
}

function stopAuthTimers(op) {
  if (op.windowTimer) {
    clearTimeout(op.windowTimer);
    op.windowTimer = null;
  }
}

function cleanupAuthAttemptLater(op, delay = 60_000) {
  if (op.cleanupTimer) clearTimeout(op.cleanupTimer);
  const timer = setTimeout(() => {
    if (authAttempts.get(op.id) === op) authAttempts.delete(op.id);
  }, delay);
  timer.unref?.();
  op.cleanupTimer = timer;
}

function setPhase(op, phase) {
  if (op.done) return;
  if (op.phase !== phase) op.phase = phase;
  emitAuthStatus(op);
}

async function releaseAuthContext(op) {
  const context = op.context;
  op.context = null;
  if (!context) return;
  activeReportContexts = Math.max(0, activeReportContexts - 1);
  await context.close().catch(() => {});
  scheduleReportBrowserClose();
}

function failAuth(op, phase, message, code) {
  if (op.done) return;
  op.done = true;
  op.phase = phase;
  op.error = message;
  op.code = code || (phase === 'timeout' ? 'MYAMRITA_AUTH_TIMEOUT' : phase === 'cancelled' ? 'MYAMRITA_AUTH_CANCELLED' : 'MYAMRITA_AUTH_FAILED');
  stopAuthTimers(op);
  emitAuthStatus(op);
  releaseAuthContext(op).catch(() => {});
  cleanupAuthAttemptLater(op);
}

/**
 * Start a lightweight connection attempt. The student signs in through the
 * official MyAmrita page in their own browser; no browser or network activity
 * is started on the server until they finish the connection there.
 */
export async function startMyAmritaAuth({ remember } = {}) {
  const active = [...authAttempts.values()].filter((op) => !op.done && !op.disposed).length;
  if (active >= MAX_AUTH_ATTEMPTS) {
    throw serviceError('MYAMRITA_BUSY', 'Too many sign-in attempts are in progress. Please wait a moment and try again.', 429);
  }
  const authId = crypto.randomBytes(16).toString('hex');
  const op = {
    id: authId,
    createdAt: Date.now(),
    remember: remember !== false,
    phase: 'waiting-browser',
    error: null,
    code: null,
    done: false,
    disposed: false,
    importing: false,
    windowTimer: null,
    cleanupTimer: null,
    statusClients: new Set(),
    context: null,
    result: null,
  };
  authAttempts.set(authId, op);
  op.windowTimer = setTimeout(() => {
    if (!op.done) failAuth(op, 'timeout', 'The sign-in session expired. Please start again.', 'MYAMRITA_AUTH_TIMEOUT');
  }, AUTH_WINDOW_MS);
  op.windowTimer.unref?.();
  return {
    authId,
    phase: op.phase,
    portalUrl: PORTAL_ATTENDANCE_URL,
    expiresInSeconds: Math.floor(AUTH_WINDOW_MS / 1000),
  };
}

/** Parse the Student Portal cookie header sent by the bookmarklet. */
function parsePortalCookieHeader(cookieHeader) {
  const invalid = () => serviceError(
    'MYAMRITA_SESSION_INVALID',
    'Open your MyAmrita Student Portal, then click the Connect to AUMS bookmark again.',
    400,
  );
  if (typeof cookieHeader !== 'string' || !cookieHeader.trim() || cookieHeader.length > IMPORT_COOKIE_LIMIT) {
    throw invalid();
  }
  const seen = new Map();
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator <= 0) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(name) || !value || value.length > 4096 || /[\r\n\0]/.test(value)) continue;
    seen.set(name, value);
    if (seen.size >= 20) break;
  }
  const phpSession = seen.get('PHPSESSID');
  if (!/^[A-Za-z0-9._-]{8,512}$/.test(phpSession || '')) throw invalid();
  return [...seen.entries()].map(([name, value]) => ({
    name,
    value,
    domain: 'students.amrita.edu',
    path: '/',
    expires: -1,
    httpOnly: false,
    secure: false,
    sameSite: 'Lax',
  }));
}

/**
 * Import the Student Portal session from the student's own browser (the
 * bookmarklet posts document.cookie here while on students.amrita.edu), verify
 * it against the portal reports, and store it encrypted server-side.
 */
export async function importMyAmritaSession(authId, { cookieHeader } = {}) {
  if (typeof authId !== 'string' || !/^[a-f0-9]{32}$/.test(authId)) {
    throw serviceError('MYAMRITA_AUTH_NOT_FOUND', 'The connection request was not found or expired. Please start again.', 404);
  }
  const op = authAttempts.get(authId);
  if (!op || op.disposed) {
    throw serviceError('MYAMRITA_AUTH_NOT_FOUND', 'The connection request was not found or expired. Please start again.', 404);
  }
  if (op.done) {
    if (op.phase === 'complete' && op.result) return op.result;
    throw serviceError('MYAMRITA_AUTH_CANCELLED', op.error || 'This connection request is no longer active. Please start again.', 409);
  }
  if (op.importing) {
    throw serviceError('MYAMRITA_IMPORT_BUSY', 'A connection attempt is already in progress.', 409);
  }
  const cookies = parsePortalCookieHeader(cookieHeader);
  op.importing = true;
  setPhase(op, 'connecting');
  try {
    const browser = await getReportBrowser();
    const context = await browser.newContext({ storageState: { cookies, origins: [] }, acceptDownloads: false });
    op.context = context;
    activeReportContexts += 1;
    if (op.done || op.disposed) throw serviceError('MYAMRITA_AUTH_CANCELLED', 'Sign-in was cancelled.', 409);

    const session = createSessionRecord({ cookies, origins: [] }, op.remember);
    setPhase(op, 'retrieving');
    const payload = await doRefresh(session, { context, ignoreNeedsReconnect: true });
    if (op.done || op.disposed) throw serviceError('MYAMRITA_AUTH_CANCELLED', 'Sign-in was cancelled.', 409);
    if (payload.needsReconnect || (!payload.profile && !payload.attendance)) {
      throw serviceError(
        'MYAMRITA_SESSION_INVALID',
        'Your Student Portal session was not accepted. Open the Student Portal page after signing in, then click the Connect to AUMS bookmark again.',
        401,
      );
    }
    try {
      const fresh = await context.storageState();
      if (fresh && Array.isArray(fresh.cookies)) session.storageState = fresh;
    } catch { /* keep the verified cookie state */ }
    await persistSession(session);
    sessions.set(session.hash, session);
    op.result = { sessionId: session.token, data: buildConnectionPayload(session, { cached: false }) };
    await releaseAuthContext(op);
    op.importing = false;
    op.done = true;
    op.phase = 'complete';
    op.error = null;
    op.code = null;
    emitAuthStatus(op);
    cleanupAuthAttemptLater(op, 2 * 60 * 1000);
    return op.result;
  } catch (error) {
    op.importing = false;
    await releaseAuthContext(op);
    if (op.done || op.disposed) {
      throw serviceError('MYAMRITA_AUTH_CANCELLED', 'Sign-in was cancelled.', 409);
    }
    setPhase(op, 'waiting-browser');
    if (isMyAmritaError(error)) {
      if (error.code !== 'MYAMRITA_SESSION_INVALID') {
        console.warn('[MYAMRITA] Portal session import failed:', error.code);
      }
      throw error;
    }
    console.warn('[MYAMRITA] Portal session import failed:', error?.name || 'error');
    throw serviceError('MYAMRITA_PORTAL_UNAVAILABLE', 'Could not verify your Student Portal session. Please click the Connect to AUMS bookmark again.', 502);
  } finally {
    op.importing = false;
  }
}

/** Poll a connection attempt. Returns null for an unknown/expired authId. */
export function getMyAmritaAuthStatus(authId) {
  if (typeof authId !== 'string' || !/^[a-f0-9]{32}$/.test(authId)) return null;
  const op = authAttempts.get(authId);
  if (!op) return null;
  return buildAuthStatus(op);
}

/** Cancel an in-flight connection attempt. */
export function cancelMyAmritaAuth(authId) {
  if (typeof authId !== 'string' || !/^[a-f0-9]{32}$/.test(authId)) return false;
  const op = authAttempts.get(authId);
  if (!op) return false;
  if (!op.done) {
    failAuth(op, 'cancelled', 'Sign-in was cancelled.', 'MYAMRITA_AUTH_CANCELLED');
  }
  return true;
}

/**
 * Event-driven status stream for one connection attempt. Returns false for an
 * unknown/invalid authId so the route can respond with JSON before SSE headers.
 */
export function openMyAmritaAuthStatusStream(authId, res) {
  if (typeof authId !== 'string' || !/^[a-f0-9]{32}$/.test(authId)) return false;
  const op = authAttempts.get(authId);
  if (!op) return false;

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const status = buildAuthStatus(op);
  res.write(`data: ${JSON.stringify(status)}\n\n`);
  if (op.done || op.phase === 'complete') {
    res.end();
    return true;
  }
  op.statusClients.add(res);

  const heartbeat = setInterval(() => {
    try {
      if (!res.writableEnded) res.write(':\n\n');
    } catch { /* disconnected */ }
  }, AUTH_STATUS_HEARTBEAT_MS);
  heartbeat.unref?.();

  const cleanup = () => {
    clearInterval(heartbeat);
    op.statusClients.delete(res);
  };
  res.on('close', cleanup);
  return true;
}

// ---------------------------------------------------------------------------
// Report retrieval
// ---------------------------------------------------------------------------

function classifyPortalResponse(response, routeLabel) {
  const status = response.status();
  if (status >= 300 && status < 400) {
    const location = response.headers()['location'] || '';
    let target = null;
    try { target = new URL(location, PORTAL); } catch { /* malformed */ }
    const isSignIn = !target || (
      (target.hostname === 'my.amrita.edu' && /\/index\/login/i.test(target.pathname)) ||
      (target.hostname === 'students.amrita.edu' && /(signout|login)/i.test(target.pathname))
    );
    if (isSignIn) {
      throw serviceError('MYAMRITA_SESSION_EXPIRED', 'MyAmrita sign-in is required.', 401);
    }
    throw serviceError('MYAMRITA_UNAVAILABLE', `${routeLabel} returned an unexpected redirect.`, 502);
  }
  if (status === 401 || status === 403) {
    throw serviceError('MYAMRITA_SESSION_EXPIRED', 'MyAmrita sign-in is required.', 401);
  }
  if (status !== 200) {
    throw serviceError('MYAMRITA_UNAVAILABLE', `${routeLabel} is temporarily unavailable.`, 502);
  }
  const contentType = response.headers()['content-type'] || '';
  if (!/^text\/html\b/i.test(contentType)) {
    throw serviceError('MYAMRITA_UNAVAILABLE', `${routeLabel} returned an unexpected response.`, 502);
  }
}

async function portalRequest(request, url, routeLabel) {
  let response;
  try {
    response = await request.get(url, {
      maxRedirects: 0,
      timeout: REPORT_TIMEOUT_MS,
      failOnStatusCode: false,
      headers: { Accept: 'text/html,application/xhtml+xml' },
    });
  } catch (error) {
    if (error?.name === 'TimeoutError' || /timeout/i.test(String(error?.message || ''))) {
      throw serviceError('MYAMRITA_TIMEOUT', `${routeLabel} took too long to respond.`, 504);
    }
    throw serviceError('MYAMRITA_UNAVAILABLE', `${routeLabel} is temporarily unavailable.`, 502);
  }
  classifyPortalResponse(response, routeLabel);
  try {
    return await response.text();
  } catch {
    throw serviceError('MYAMRITA_UNAVAILABLE', `${routeLabel} could not be read.`, 502);
  }
}

async function fetchAttendanceReport(request, requestedTerm) {
  const url = new URL(ATTENDANCE_URL);
  if (requestedTerm) url.searchParams.set('academic_term_id', requestedTerm);
  const html = await portalRequest(request, url.href, 'MyAmrita attendance');
  let parsed;
  try {
    parsed = parseMyAmritaAttendance(html);
  } catch (error) {
    throw serviceError(error?.code || 'MYAMRITA_ATTENDANCE_FORMAT', 'MyAmrita returned an unrecognized attendance page.', 502);
  }
  if (!parsed.selectedTermId) {
    throw serviceError('MYAMRITA_ATTENDANCE_FORMAT', 'MyAmrita attendance did not identify the selected term.', 502);
  }
  if (requestedTerm && parsed.selectedTermId !== requestedTerm) {
    throw serviceError('MYAMRITA_TERM_MISMATCH', 'MyAmrita did not return the selected term.', 502);
  }
  return parsed;
}

async function fetchProfileReport(request) {
  const html = await portalRequest(request, PROFILE_URL, 'MyAmrita profile');
  let parsed;
  try {
    parsed = parseMyAmritaProfile(html);
  } catch (error) {
    throw serviceError(error?.code || 'MYAMRITA_PROFILE_FORMAT', 'MyAmrita returned an unrecognized profile page.', 502);
  }
  return parsed.profile;
}

async function fetchAbsencesReport(request, termId) {
  const url = new URL(ABSENCES_URL);
  if (termId) url.searchParams.set('academic_term_id', termId);
  const html = await portalRequest(request, url.href, 'MyAmrita absent report');
  let parsed;
  try {
    parsed = parseMyAmritaAbsences(html, termId);
  } catch (error) {
    if (error?.code === 'MYAMRITA_ABSENCES_TERM_MISMATCH') {
      throw serviceError('MYAMRITA_ABSENCES_TERM_MISMATCH', 'MyAmrita absent report did not return the selected term.', 502);
    }
    throw serviceError(error?.code || 'MYAMRITA_ABSENCES_FORMAT', 'MyAmrita returned an unrecognized absences page.', 502);
  }
  return parsed;
}

function settle(promise) {
  return promise.then(
    (value) => ({ ok: true, value }),
    (error) => ({ ok: false, error })
  );
}

async function doRefresh(session, { requestedTerm, context: providedContext, ignoreNeedsReconnect = false } = {}) {
  if (!ignoreNeedsReconnect && session.needsReconnect) {
    return buildConnectionPayload(session, { cached: true });
  }
  const now = Date.now();
  const reportErrors = {};
  let expired = false;
  let anyUpdated = false;
  let restoreProblem = false;

  let context = providedContext || null;
  let ownsContext = false;
  if (!context) {
    try {
      const browser = await getReportBrowser();
      context = await browser.newContext({ storageState: session.storageState, acceptDownloads: false });
      ownsContext = true;
      activeReportContexts += 1;
    } catch {
      session.needsReconnect = true;
      await persistSession(session);
      return buildConnectionPayload(session, { cached: true, reportErrors: { session: 'Your saved MyAmrita connection could not be restored. Please reconnect.' } });
    }
  }

  try {
    const request = context.request;
    const attendancePromise = fetchAttendanceReport(request, requestedTerm || null).then(
      (value) => ({ ok: true, value }),
      (error) => ({ ok: false, error })
    );
    const profilePromise = fetchProfileReport(request).then(
      (value) => ({ ok: true, value }),
      (error) => ({ ok: false, error })
    );

    const attendanceOutcome = await attendancePromise;

    let absTerm = requestedTerm || null;
    let absencesPromise = null;
    if (attendanceOutcome.ok) {
      absTerm = attendanceOutcome.value.selectedTermId;
      absencesPromise = fetchAbsencesReport(request, absTerm).then(
        (value) => ({ ok: true, value }),
        (error) => ({ ok: false, error })
      );
    } else if (attendanceOutcome.error?.code !== 'MYAMRITA_SESSION_EXPIRED') {
      absTerm = requestedTerm || session.selectedTermId || null;
      if (absTerm) {
        absencesPromise = fetchAbsencesReport(request, absTerm).then(
          (value) => ({ ok: true, value }),
          (error) => ({ ok: false, error })
        );
      }
    }

    const [profileOutcome, absencesOutcome] = await Promise.all([
      profilePromise,
      absencesPromise || Promise.resolve(null),
    ]);

    if (attendanceOutcome.ok) {
      session.terms = attendanceOutcome.value.terms;
      session.selectedTermId = attendanceOutcome.value.selectedTermId;
      session.attendanceByTerm[attendanceOutcome.value.selectedTermId] = {
        subjects: attendanceOutcome.value.subjects,
        updatedAt: new Date(now).toISOString(),
      };
      anyUpdated = true;
    } else if (attendanceOutcome.error?.code === 'MYAMRITA_SESSION_EXPIRED') {
      expired = true;
      reportErrors.attendance = friendlyReportError('MYAMRITA_SESSION_EXPIRED');
      reportErrors.session = friendlyReportError('MYAMRITA_SESSION_EXPIRED');
    } else {
      reportErrors.attendance = friendlyReportError(attendanceOutcome.error?.code);
    }

    if (profileOutcome.ok) {
      session.profile = { ...profileOutcome.value, updatedAt: new Date(now).toISOString() };
      anyUpdated = true;
    } else if (profileOutcome.error?.code === 'MYAMRITA_SESSION_EXPIRED') {
      expired = true;
      reportErrors.profile = friendlyReportError('MYAMRITA_SESSION_EXPIRED');
      reportErrors.session = friendlyReportError('MYAMRITA_SESSION_EXPIRED');
    } else {
      reportErrors.profile = friendlyReportError(profileOutcome.error?.code);
    }

    if (absencesOutcome) {
      if (absencesOutcome.ok) {
        const term = absencesOutcome.value.selectedTermId;
        if (term && TERM_ID.test(term)) {
          session.absencesByTerm[term] = {
            absences: absencesOutcome.value.absences,
            updatedAt: new Date(now).toISOString(),
          };
          anyUpdated = true;
        }
      } else if (absencesOutcome.error?.code === 'MYAMRITA_SESSION_EXPIRED') {
        expired = true;
        reportErrors.absences = friendlyReportError('MYAMRITA_SESSION_EXPIRED');
        reportErrors.session = friendlyReportError('MYAMRITA_SESSION_EXPIRED');
      } else {
        reportErrors.absences = friendlyReportError(absencesOutcome.error?.code);
      }
    }

    try {
      const freshState = await context.storageState();
      if (freshState && Array.isArray(freshState.cookies)) session.storageState = freshState;
    } catch { /* keep existing state */ }

    const hadErrors = Object.keys(reportErrors).length > 0 || expired;
    // A partial refresh updates the reports that succeeded (their own
    // updatedAt timestamps) but must not claim a new full successful refresh.
    if (anyUpdated && (!hadErrors || !session.lastSuccessfulRefresh)) {
      session.lastSuccessfulRefresh = new Date(now).toISOString();
    }
    if (expired) {
      session.needsReconnect = true;
      reportErrors.session = reportErrors.session || friendlyReportError('MYAMRITA_SESSION_EXPIRED');
    }
    session.reportStatus = {
      at: new Date(now).toISOString(),
      errors: reportErrors,
    };
  } catch {
    restoreProblem = true;
    // Keep every cached report; mark the connection as needing renewal.
    session.needsReconnect = true;
    reportErrors.session = 'MyAmrita could not be reached. Showing saved information.';
  } finally {
    if (ownsContext && context) {
      await context.close().catch(() => {});
      activeReportContexts = Math.max(0, activeReportContexts - 1);
      scheduleReportBrowserClose();
    }
  }

  if (!restoreProblem) await persistSession(session);
  else await persistSession(session).catch(() => {});

  return buildConnectionPayload(session, {
    cached: !anyUpdated || expired,
    reportErrors,
    selectedTermId: session.selectedTermId,
  });
}

/** Cached connection state for a session token; null when unknown/expired. */
export async function getMyAmritaSession(token) {
  const session = await resolveSession(token);
  if (!session) return null;
  return buildConnectionPayload(session, { cached: true });
}

/** Live refresh of the selected term (or a newly requested term). */
export async function refreshMyAmritaSession(token, { term } = {}) {
  const session = await resolveSession(token);
  if (!session) throw serviceError('MYAMRITA_SESSION_NOT_FOUND', 'Your MyAmrita connection was not found. Please reconnect.', 404);
  if (term !== undefined && term !== null && term !== '' && !isValidMyAmritaTerm(term)) {
    throw serviceError('INVALID_TERM', 'Select a valid academic term.', 400);
  }
  return queueSession(session, async () => {
    // The stored session may have been removed while queued.
    if (session.expiresAt <= Date.now()) {
      throw serviceError('MYAMRITA_SESSION_NOT_FOUND', 'Your MyAmrita connection expired. Please reconnect.', 404);
    }
    // Preserve the student's selected academic term when no term is supplied.
    return doRefresh(session, { requestedTerm: term || session.selectedTermId || null });
  });
}

/** Remove a session and its encrypted state. Returns true if one was removed. */
export async function disconnectMyAmritaSession(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return false;
  const hash = hashToken(token);
  const file = path.join(STORE_DIR, `${hash}.json`);
  const session = sessions.get(hash);
  let fileExisted = false;
  try {
    await fsp.access(file);
    fileExisted = true;
  } catch { /* no file */ }
  const remove = async () => {
    sessions.delete(hash);
    await fsp.rm(file, { force: true }).catch(() => {});
  };
  if (session) {
    // Wait for an in-flight refresh to finish before deleting, so it cannot
    // re-persist the session after the student disconnected.
    await queueSession(session, remove);
    return true;
  }
  await remove();
  return fileExisted;
}

// ---------------------------------------------------------------------------
// Housekeeping
// ---------------------------------------------------------------------------

const sessionCleanupTimer = setInterval(async () => {
  const now = Date.now();
  for (const [hash, session] of sessions.entries()) {
    if (session.expiresAt <= now) {
      sessions.delete(hash);
      await fsp.rm(path.join(STORE_DIR, `${hash}.json`), { force: true }).catch(() => {});
    }
  }
  try {
    const entries = await fsp.readdir(STORE_DIR);
    for (const name of entries) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      const file = path.join(STORE_DIR, name);
      try {
        const raw = await fsp.readFile(file, 'utf8');
        const envelope = JSON.parse(raw);
        if (typeof envelope?.expiresAt === 'number' && envelope.expiresAt <= now) {
          await fsp.rm(file, { force: true }).catch(() => {});
        }
      } catch { /* leave unreadable files for manual cleanup */ }
    }
  } catch { /* store directory may not exist yet */ }
}, 30 * 60 * 1000);
sessionCleanupTimer.unref?.();

const authCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [id, op] of authAttempts.entries()) {
    if (op.done && now - op.createdAt > 10 * 60 * 1000) authAttempts.delete(id);
    if (!op.done && now - op.createdAt > AUTH_WINDOW_MS + 5000) failAuth(op, 'timeout', 'The sign-in window expired. Please try again.', 'MYAMRITA_AUTH_TIMEOUT');
  }
}, 60 * 1000);
authCleanupTimer.unref?.();

/** Close every browser and cancel in-flight attempts (server shutdown). */
export async function shutdownMyAmrita() {
  clearInterval(sessionCleanupTimer);
  clearInterval(authCleanupTimer);
  if (reportBrowserIdleTimer) clearTimeout(reportBrowserIdleTimer);
  for (const op of authAttempts.values()) {
    stopAuthTimers(op);
    if (op.cleanupTimer) clearTimeout(op.cleanupTimer);
    op.done = true;
    op.phase = 'cancelled';
    op.code = 'MYAMRITA_AUTH_CANCELLED';
    op.error = 'Sign-in was cancelled.';
    for (const client of op.statusClients) {
      try {
        if (!client.writableEnded) client.end();
      } catch { /* disconnected */ }
    }
    op.statusClients.clear();
    await releaseAuthContext(op);
  }
  authAttempts.clear();
  if (reportBrowser) {
    const browser = reportBrowser;
    reportBrowser = null;
    reportBrowserPromise = null;
    await browser.close().catch(() => {});
  }
}
