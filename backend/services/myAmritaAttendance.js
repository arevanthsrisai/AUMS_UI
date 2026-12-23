import { parseMyAmritaAttendance } from '../parsers/myAmritaAttendance.js';

const ORIGIN = 'https://students.amrita.edu';
const ATTENDANCE_URL = `${ORIGIN}/client/class-attendance`;

function failure(code, message, status) {
  return Object.assign(new Error(message), { code, status });
}

/** Read attendance using a server-side, TLS-verifying Axios session authorized for this student. */
export async function readMyAmritaAttendance(client, academicTermId) {
  const url = new URL(ATTENDANCE_URL);
  if (academicTermId !== undefined) {
    if (typeof academicTermId !== 'string' || !/^\d{1,16}$/.test(academicTermId)) {
      throw failure('INVALID_TERM', 'Select a valid MyAmrita academic term.', 400);
    }
    url.searchParams.set('academic_term_id', academicTermId);
  }

  let response;
  try {
    response = await client.get(url.href, {
      maxRedirects: 0,
      timeout: 12_000,
      maxContentLength: 1024 * 1024,
      responseType: 'text',
      validateStatus: () => true,
      headers: { Accept: 'text/html' },
    });
  } catch (error) {
    // An Axios error may include the request headers. Never propagate it.
    if (error?.code === 'ECONNABORTED' || error?.code === 'ETIMEDOUT') {
      throw failure('MYAMRITA_TIMEOUT', 'MyAmrita took too long to respond.', 504);
    }
    throw failure('MYAMRITA_UNAVAILABLE', 'MyAmrita attendance is temporarily unavailable.', 502);
  }

  let target;
  const location = response.headers.location;
  if (response.status >= 300 && response.status < 400 && typeof location === 'string') {
    try { target = new URL(location, url); } catch { /* malformed redirect */ }
  }
  if (response.status === 401 || (target?.origin === ORIGIN && target.pathname === '/index/signout') ||
      (target?.origin === 'https://my.amrita.edu' && target.pathname === '/index/login')) {
    throw failure('MYAMRITA_SIGN_IN_REQUIRED', 'Connect or sign back in to MyAmrita.', 401);
  }
  if (response.status !== 200 || !/^text\/html\b/i.test(response.headers['content-type'] ?? '') || typeof response.data !== 'string') {
    throw failure('MYAMRITA_UNAVAILABLE', 'MyAmrita attendance is temporarily unavailable.', 502);
  }

  let data;
  try {
    data = parseMyAmritaAttendance(response.data);
  } catch (error) {
    if (error.code !== 'MYAMRITA_ATTENDANCE_FORMAT') throw error;
    throw failure(error.code, error.message, 502);
  }
  if (!data.selectedTermId || (academicTermId !== undefined && data.selectedTermId !== academicTermId)) {
    throw failure('MYAMRITA_TERM_MISMATCH', 'MyAmrita did not return the selected term.', 502);
  }
  return { ...data, updatedAt: new Date().toISOString() };
}