import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const storeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'myamrita-session-test-'));
process.env.MYAMRITA_SESSION_DIR = storeDir;
process.env.MYAMRITA_SESSION_KEY = 'myamrita-session-regression-test-key';

const {
  getMyAmritaSession,
  refreshMyAmritaSession,
  disconnectMyAmritaSession,
  shutdownMyAmrita,
  openMyAmritaAuthStatusStream,
  startMyAmritaAuth,
  importMyAmritaSession,
  cancelMyAmritaAuth,
  getMyAmritaAuthStatus,
} = await import('../services/myAmritaAuth.js');

const encryptionKey = crypto.createHash('sha256').update(process.env.MYAMRITA_SESSION_KEY).digest();

function encryptJson(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}

function tokenFor(label) {
  return crypto.createHash('sha256').update(label).digest('hex');
}

function fileFor(token) {
  return path.join(storeDir, `${crypto.createHash('sha256').update(token).digest('hex')}.json`);
}

async function writeStoredSession(token, overrides = {}) {
  const now = Date.now();
  const updatedAt = new Date(now).toISOString();
  const payload = {
    storageState: {
      cookies: [{
        name: 'PHPSESSID',
        value: 'super-secret-cookie-value',
        domain: 'students.amrita.edu',
        path: '/',
        expires: -1,
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
      }],
      origins: [],
    },
    remember: true,
    createdAt: now,
    expiresAt: now + 60_000,
    needsReconnect: true,
    terms: [{ id: '12', name: 'Sample Term' }],
    selectedTermId: '12',
    profile: { name: 'Sample Student', rollNumber: 'AB.SC.U4CSE24001', updatedAt },
    attendanceByTerm: {
      12: {
        subjects: [{
          courseId: 'SEC.1',
          className: 'CLASS.1',
          courseCode: 'CSE101',
          name: 'Intro to Computing',
          faculty: ['Teacher A'],
          totalClasses: 10,
          attendedClasses: 9,
          dutyLeave: 0,
          absent: 1,
          attendance: 90,
          medicalLeave: 0,
        }],
        updatedAt,
      },
    },
    absencesByTerm: {
      12: {
        absences: [{ courseId: 'SEC.1', dates: [{ date: '2026-08-10', period: '2' }] }],
        updatedAt,
      },
    },
    lastSuccessfulRefresh: '2026-12-23T19:24:26.628Z',
    reportStatus: {},
    ...overrides,
  };
  const envelope = { v: 1, expiresAt: payload.expiresAt, payload: encryptJson(payload) };
  await fs.writeFile(fileFor(token), JSON.stringify(envelope), { mode: 0o600 });
  return payload;
}

after(async () => {
  await shutdownMyAmrita();
  await fs.rm(storeDir, { recursive: true, force: true });
});

test('reconnect-required sessions keep last-known-good reports without launching a browser', async () => {
  const token = tokenFor('reconnect');
  await writeStoredSession(token);

  const cached = await getMyAmritaSession(token);
  assert.ok(cached);
  assert.equal(cached.needsReconnect, true);
  assert.equal(cached.remember, true);
  assert.equal(cached.profile.name, 'Sample Student');
  assert.equal(cached.attendance.subjects.length, 1);
  assert.equal(cached.absences.absences[0].dates.length, 1);
  assert.equal(cached.lastSuccessfulRefresh, '2026-12-23T19:24:26.628Z');
  assert.equal(JSON.stringify(cached).includes('super-secret-cookie-value'), false);

  // A needs-reconnect session returns its cached data instead of starting a
  // browser context; no Chromium is available in this test process.
  const refreshed = await refreshMyAmritaSession(token, { term: '12' });
  assert.equal(refreshed.needsReconnect, true);
  assert.equal(refreshed.cached, true);
  assert.equal(refreshed.profile.name, 'Sample Student');
  assert.equal(refreshed.attendance.subjects.length, 1);
  assert.equal(refreshed.lastSuccessfulRefresh, '2026-12-23T19:24:26.628Z');

  const raw = await fs.readFile(fileFor(token), 'utf8');
  assert.equal(raw.includes('Sample Student'), false);
  assert.equal(raw.includes('super-secret-cookie-value'), false);
});

test('unremembered sessions report remember=false for session-only browser storage', async () => {
  const token = tokenFor('session-only');
  await writeStoredSession(token, { remember: false });

  const cached = await getMyAmritaSession(token);
  assert.equal(cached.remember, false);
  assert.equal(cached.needsReconnect, true);
});

test('disconnect removes the session from memory and encrypted disk storage', async () => {
  const token = tokenFor('disconnect');
  await writeStoredSession(token, { needsReconnect: false });

  const cached = await getMyAmritaSession(token);
  assert.equal(cached.needsReconnect, false);

  assert.equal(await disconnectMyAmritaSession(token), true);
  assert.equal(await getMyAmritaSession(token), null);
  await assert.rejects(fs.access(fileFor(token)));
  assert.equal(await disconnectMyAmritaSession(token), false);
  await assert.rejects(
    () => refreshMyAmritaSession(token, {}),
    (error) => error.code === 'MYAMRITA_SESSION_NOT_FOUND' && error.status === 404,
  );
});

test('sessions are isolated by opaque token', async () => {
  const tokenA = tokenFor('isolation-a');
  const tokenB = tokenFor('isolation-b');
  await writeStoredSession(tokenA, { profile: { name: 'Student A', rollNumber: 'A1', updatedAt: new Date().toISOString() } });
  await writeStoredSession(tokenB, { profile: { name: 'Student B', rollNumber: 'B1', updatedAt: new Date().toISOString() } });

  const sessionA = await getMyAmritaSession(tokenA);
  const sessionB = await getMyAmritaSession(tokenB);
  assert.equal(sessionA.profile.name, 'Student A');
  assert.equal(sessionB.profile.name, 'Student B');
  assert.notEqual(fileFor(tokenA), fileFor(tokenB));
  assert.equal(JSON.stringify(sessionA).includes('super-secret-cookie-value'), false);

  assert.equal(await disconnectMyAmritaSession(tokenA), true);
  assert.equal(await getMyAmritaSession(tokenA), null);
  const surviving = await getMyAmritaSession(tokenB);
  assert.ok(surviving);
  assert.equal(surviving.profile.name, 'Student B');
});

test('expired sessions are rejected and their encrypted file is removed', async () => {
  const token = tokenFor('expired');
  await writeStoredSession(token, { expiresAt: Date.now() - 1000 });

  assert.equal(await getMyAmritaSession(token), null);
  await assert.rejects(fs.access(fileFor(token)));
});

test('auth status stream is auth-bound and rejects unknown attempts before writing headers', () => {
  const touched = [];
  const fakeRes = {
    status(code) { touched.push(['status', code]); return this; },
    setHeader() { touched.push(['header']); return this; },
    flushHeaders() { touched.push(['flush']); },
    write() { touched.push(['write']); },
    end() { touched.push(['end']); },
  };
  const unknown = '0'.repeat(32);

  assert.equal(openMyAmritaAuthStatusStream('not-an-id', fakeRes), false);
  assert.equal(openMyAmritaAuthStatusStream(unknown, fakeRes), false);
  assert.deepEqual(touched, []);
  assert.equal(getMyAmritaAuthStatus(unknown), null);
  assert.equal(cancelMyAmritaAuth(unknown), false);
  assert.equal(cancelMyAmritaAuth('not-an-id'), false);
});

test('connection attempts validate pairing and portal cookie before launching a browser', async () => {
  const auth = await startMyAmritaAuth({ remember: true });
  assert.equal(auth.phase, 'waiting-browser');
  assert.match(auth.authId, /^[a-f0-9]{32}$/);
  assert.match(auth.portalUrl, /^https:\/\/students\.amrita\.edu\//);
  assert.equal(getMyAmritaAuthStatus(auth.authId).phase, 'waiting-browser');

  const validFormatCookie = 'PHPSESSID=abcdefghijklmnopqrstuvwxyz012345';
  await assert.rejects(
    () => importMyAmritaSession('0'.repeat(32), { cookieHeader: validFormatCookie }),
    (error) => error.code === 'MYAMRITA_AUTH_NOT_FOUND' && error.status === 404,
  );
  await assert.rejects(
    () => importMyAmritaSession(auth.authId, { cookieHeader: '' }),
    (error) => error.code === 'MYAMRITA_SESSION_INVALID' && error.status === 400,
  );
  await assert.rejects(
    () => importMyAmritaSession(auth.authId, { cookieHeader: `PHPSESSID=${'a'.repeat(5000)}` }),
    (error) => error.code === 'MYAMRITA_SESSION_INVALID',
  );
  // Validation failures leave the attempt active so the student can click the
  // bookmark again, and never start a browser.
  assert.equal(getMyAmritaAuthStatus(auth.authId).phase, 'waiting-browser');

  assert.equal(cancelMyAmritaAuth(auth.authId), true);
  const cancelled = getMyAmritaAuthStatus(auth.authId);
  assert.equal(cancelled.phase, 'cancelled');
  assert.equal(cancelled.code, 'MYAMRITA_AUTH_CANCELLED');
  await assert.rejects(
    () => importMyAmritaSession(auth.authId, { cookieHeader: validFormatCookie }),
    (error) => error.code === 'MYAMRITA_AUTH_CANCELLED' && error.status === 409,
  );
});

test('shutdown cleanup is idempotent', async () => {
  await shutdownMyAmrita();
  await shutdownMyAmrita();
  assert.equal(getMyAmritaAuthStatus('0'.repeat(32)), null);
});
