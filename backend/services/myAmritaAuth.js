/**
 * MyAmrita authentication via temporary Playwright browser.
 *
 * The user completes Microsoft sign-in + Authenticator MFA in a visible
 * Playwright window controlled by this service. Once the Student Portal
 * session is established, Playwright's storageState() captures the full
 * browser session (cookies for both my.amrita.edu and students.amrita.edu,
 * localStorage, etc.). Chromium is then terminated completely.
 *
 * Subsequent data retrieval launches a short-lived headless Playwright
 * context, restores storageState, fetches the requested report, parses it
 * server-side, and closes the browser. Zero idle Chromium RAM.
 *
 * Session state is encrypted at rest and scoped per student. Raw cookie
 * values are never logged.
 */

import crypto from 'node:crypto';
import { chromium } from 'playwright';

const PORTAL = 'https://students.amrita.edu';
const MYAMRITA_LOGIN = 'https://my.amrita.edu/index/login';
const ATTENDANCE_URL = `${PORTAL}/client/class-attendance`;
const PROFILE_URL = `${PORTAL}/client/profile`;
const ABSENCES_URL = `${PORTAL}/client/absent-report`;

// Session TTL: 24 hours. After that the student must re-authenticate.
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
// Auth window: 10 minutes to complete Microsoft sign-in + MFA.
const AUTH_WINDOW_MS = 10 * 60 * 1000;
// Poll interval for auth progress.
const POLL_INTERVAL_MS = 1500;

let encryptionKey = null;
function getEncryptionKey() {
  if (!encryptionKey) {
    const envKey = process.env.MYAMRITA_SESSION_KEY;
    if (envKey) {
      encryptionKey = crypto.createHash('sha256').update(envKey).digest();
    } else {
      // Dev-only fallback: a per-server random key. Sessions do not survive
      // a restart (acceptable; the student re-authenticates).
      encryptionKey = crypto.randomBytes(32);
      console.warn('[MYAMRITA] MYAMRITA_SESSION_KEY not set — using ephemeral key; sessions will not survive server restart.');
    }
  }
  return encryptionKey;
}

function encryptState(state) {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = JSON.stringify(state);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, encrypted]).toString('base64');
}

function decryptState(token) {
  const key = getEncryptionKey();
  const data = Buffer.from(token, 'base64');
  const iv = data.subarray(0, 16);
  const authTag = data.subarray(16, 32);
  const encrypted = data.subarray(32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return JSON.parse(decrypted.toString('utf8'));
}

// In-memory session store: sessionId -> { encryptedState, createdAt, lastAccess, studentRef }
const myAmritaSessions = new Map();

function cleanupExpiredSessions() {
  const now = Date.now();
  for (const [id, session] of myAmritaSessions.entries()) {
    if (now - session.lastAccess > SESSION_TTL_MS) {
      console.log(`[MYAMRITA] Session ${id.substring(0, 6)}… expired`);
      myAmritaSessions.delete(id);
    }
  }
}
setInterval(cleanupExpiredSessions, 5 * 60 * 1000);

// --- Playwright auth lifecycle ----------------------------------------------

// Auth operations in flight: sessionId -> { context, page, resolve, reject, phase }
const authOperations = new Map();

/**
 * Start a MyAmrita authentication session. Launches a visible Playwright
 * browser on the MyAmrita login page. Returns { sessionId }.
 * The caller polls authStatus() until the user completes sign-in + MFA.
 */
async function startMyAmritaAuth() {
  const browser = await chromium.launch({
    channel: 'msedge',
    headless: false,
    chromiumSandbox: true,
    acceptDownloads: false,
  });
  const context = await browser.newContext({ acceptDownloads: false });
  const page = await context.newPage();
  await page.goto(MYAMRITA_LOGIN, { waitUntil: 'domcontentloaded', timeout: 30000 });

  const sessionId = Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
  const controller = {};
  const promise = new Promise((resolve, reject) => {
    controller.resolve = resolve;
    controller.reject = reject;
  });
  authOperations.set(sessionId, { browser, context, page, controller });

  // Auto-cleanup if auth never completes.
  setTimeout(() => {
    const op = authOperations.get(sessionId);
    if (op && !op.resolved) {
      op.controller.reject(new Error('AUTH_TIMEOUT'));
      cleanupAuthOp(sessionId);
    }
  }, AUTH_WINDOW_MS);

  return { sessionId };
}

/**
 * Poll the auth operation for progress. Returns { phase, mfaNumber?, error? }.
 * Phases:
 *   'on_login_page'        — on MyAmrita/Microsoft sign-in page
 *   'waiting_mfa'          — Microsoft Authenticator approval requested
 *   'mfa_number_matching'  — number matching code displayed on page
 *   'on_students_portal'   — authenticated; Student Portal reached
 *   'failed'               — authentication failed
 *   'timeout'              — auth window expired
 */
function getMyAmritaAuthStatus(sessionId) {
  const op = authOperations.get(sessionId);
  if (!op) return { phase: 'not_found', error: 'Auth session not found' };
  if (op.resolved) {
    const result = op.result;
    authOperations.delete(sessionId);
    return { phase: 'complete', ...result };
  }
  // Check for error set by controller.
  if (op.error) {
    authOperations.delete(sessionId);
    cleanupAuthOp(sessionId);
    return { phase: 'failed', error: op.error };
  }

  // Probe the current page state without blocking.
  // This is synchronous-ish: we read the URL and DOM from the existing page.
  const page = op.page;
  if (page.isClosed()) {
    return { phase: 'failed', error: 'Browser window was closed' };
  }

  return {
    phase: 'in_progress',
    url: page.url(),
    title: page.title(),
  };
}

/**
 * Internal: read the Microsoft Authenticator number-matching code from the
 * page, if present. Returns null if not found.
 * Never logs the number.
 */
async function extractMfaNumber(page) {
  try {
    return await page.evaluate(() => {
      // Microsoft number matching displays a 2-digit number in a prominent
      // element. Look for common patterns without assuming specific IDs.
      const text = document.body.innerText || '';
      const match = text.match(/\b\d{2}\b/);
      return match ? match[0] : null;
    });
  } catch {
    return null;
  }
}

/**
 * Complete the auth session: save storageState, close Chromium, store
 * encrypted session state. Returns { studentRef } (opaque reference).
 * Called by the frontend once polling reports phase 'complete'.
 */
async function completeMyAmritaAuth(sessionId) {
  const op = authOperations.get(sessionId);
  if (!op || !op.resolved) {
    throw new Error('Authentication not complete');
  }
  const { result } = op;
  const { storageState, studentRef } = result;

  const encrypted = encryptState(storageState);
  myAmritaSessions.set(sessionId, {
    encryptedState: encrypted,
    createdAt: Date.now(),
    lastAccess: Date.now(),
    studentRef,
  });

  cleanupAuthOp(sessionId);
  return { sessionId };
}

function cleanupAuthOp(sessionId) {
  const op = authOperations.get(sessionId);
  if (!op) return;
  try { op.context.close().catch(() => {}); } catch {}
  try { op.browser.close().catch(() => {}); } catch {}
  authOperations.delete(sessionId);
}

/**
 * Background task: drive the auth operation to completion.
 * Monitors the Playwright page URL/DOM to detect:
 *   - Microsoft sign-in page
 *   - Authenticator number matching
 *   - Successful navigation to Student Portal
 * Resolves with { storageState, studentRef } or rejects with an error code.
 */
function driveMyAmritaAuth(sessionId) {
  const op = authOperations.get(sessionId);
  if (!op) return;
  const { page, controller } = op;

  (async () => {
    try {
      // Phase 1: wait for navigation away from MyAmrita login or to Microsoft.
      await page.waitForURL(url => {
        const u = new URL(url);
        return u.hostname === 'login.microsoftonline.com' || u.hostname === 'students.amrita.edu';
      }, { timeout: AUTH_WINDOW_MS });

      // Phase 2: if on Microsoft, wait for either MFA prompt or redirect back.
      if (new URL(page.url()).hostname === 'login.microsoftonline.com') {
        controller.phase = 'waiting_mfa';

        // Wait for number matching (2-digit code) or navigation to portal.
        const mfaNumber = await page.evaluate(() => {
          const text = document.body.innerText || '';
          const match = text.match(/\b\d{2}\b/);
          return match ? match[0] : null;
        }).catch(() => null);

        if (mfaNumber) {
          // Store for status polling; don't log it.
          op.mfaNumber = mfaNumber;
          controller.phase = 'mfa_number_matching';
        }

        // Wait for navigation to students.amrita.edu (MFA completed).
        await page.waitForURL(url => new URL(url).hostname === 'students.amrita.edu', {
          timeout: AUTH_WINDOW_MS,
        });
      }

      // Phase 3: on students.amrita.edu — wait for attendance report table.
      await page.waitForURL(url => new URL(url).pathname === '/client/class-attendance', {
        timeout: AUTH_WINDOW_MS,
      });
      await page.waitForSelector('table#home_tab', { state: 'visible', timeout: 10000 });

      // Capture session state.
      const storageState = await page.context().storageState();
      // Opaque student reference: we don't read or store PII.
      const studentRef = `student_${Date.now()}`;

      controller.phase = 'on_students_portal';
      controller.resolve({ storageState, studentRef });
      op.resolved = true;
    } catch (error) {
      if (error.name === 'TimeoutError') {
        controller.reject(new Error('AUTH_TIMEOUT'));
      } else {
        controller.reject(error);
      }
      op.resolved = true;
    }
  })().catch(() => {
    // Unhandled errors from the drive task.
  });
}

// --- Data retrieval via restored headless context ---------------------------

/**
 * Fetch a MyAmrita report using a restored headless Playwright context.
 * Launches Chromium, restores storageState, navigates to the report URL,
 * returns the page HTML. Chromium is closed before returning.
 */
async function fetchReportHtml(sessionId, reportUrl) {
  const session = myAmritaSessions.get(sessionId);
  if (!session) throw new Error('SESSION_EXPIRED');
  session.lastAccess = Date.now();

  const storageState = decryptState(session.encryptedState);

  const browser = await chromium.launch({
    channel: 'msedge',
    headless: true,
    chromiumSandbox: true,
    acceptDownloads: false,
  });
  try {
    const context = await browser.newContext({ storageState });
    const page = await context.newPage();
    const response = await page.goto(reportUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });

    // If redirected to signout, the session is expired.
    const finalUrl = new URL(response.url());
    if (finalUrl.pathname.includes('signout') || response.status() !== 200) {
      throw new Error('SESSION_EXPIRED');
    }

    // Wait for the report content to render.
    await page.waitForTimeout(1000);
    const html = await page.content();
    await context.close();
    return html;
  } finally {
    await browser.close().catch(() => {});
  }
}

// --- Public API ------------------------------------------------------------

export function getMyAmritaSessions() {
  return myAmritaSessions;
}

export { fetchReportHtml, PORTAL, ATTENDANCE_URL, PROFILE_URL, ABSENCES_URL };
export { startMyAmritaAuth, getMyAmritaAuthStatus, completeMyAmritaAuth, driveMyAmritaAuth, cleanupExpiredSessions };
