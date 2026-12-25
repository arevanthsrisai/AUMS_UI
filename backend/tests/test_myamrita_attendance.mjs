import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMyAmritaAttendance } from '../parsers/myAmritaAttendance.js';
import { readMyAmritaAttendance } from '../services/myAmritaAttendance.js';

// Synthetic data, following the HAR's unusual all-<th> layout.
const row = (...cells) => '<tr>' + cells.map((s) => `<th>${s}</th>`).join('') + '</tr>';
const headers = row('Sl No', 'Class Name', 'Course', 'Faculty', 'Total', 'Present', 'Duty Leave', 'Absent', 'Percentage', 'Medical');
const first = row('1', 'SECTION.A.TEST001', 'TEST001<br>Example Course', 'Teacher A<br>Teacher B', '12', '8', '1', '2', '83.33', '1');
const second = row('2', 'SECTION.B.TEST001', 'TEST001<br>Example Course', '', '0', '0', '0', '0', '0', '0');
const third = row('3', 'SECTION.C.TEST002', 'TEST002<br>Other Course', '', 'bad', '', '—', '-1', '101', '');
const page = (data = first + second + third) => `
  <select name="academic_term_id">
    <option value="">Choose</option><option value="10">Sample Odd Sem</option>
    <option value="11" selected>Sample Even Sem</option>
  </select><table id="home_tab">${headers}${data}</table>`;

test('discovers terms, retains sections, and preserves the published percentage and counts independently', () => {
  const result = parseMyAmritaAttendance(page());
  assert.deepEqual(result.terms, [{ id: '10', name: 'Sample Odd Sem' }, { id: '11', name: 'Sample Even Sem' }]);
  assert.equal(result.selectedTermId, '11');
  assert.deepEqual(result.subjects[0], {
    courseId: 'SECTION.A.TEST001', className: 'SECTION.A.TEST001', courseCode: 'TEST001', name: 'Example Course',
    faculty: ['Teacher A', 'Teacher B'], totalClasses: 12, attendedClasses: 8, dutyLeave: 1, absent: 2,
    attendance: 83.33, medicalLeave: 1,
  });
  assert.equal(result.subjects[1].courseCode, result.subjects[0].courseCode);
  assert.notEqual(result.subjects[1].courseId, result.subjects[0].courseId);
  assert.equal(result.subjects[1].totalClasses, 0);
  const malformed = result.subjects[2];
  for (const key of ['totalClasses', 'attendedClasses', 'dutyLeave', 'absent', 'attendance', 'medicalLeave']) {
    assert.equal(malformed[key], null, key);
  }
});

test('distinguishes empty attendance from an unexpected layout or login page', () => {
  assert.deepEqual(parseMyAmritaAttendance(page('')).subjects, []);
  assert.deepEqual(parseMyAmritaAttendance(page('<tr><td colspan="10">No records found.</td></tr>')).subjects, []);
  for (const html of [page(first + first), page('<tr><th>partial</th></tr>'), page().replace('Duty Leave', 'Unrecognized'), '<form>Login</form>']) {
    assert.throws(() => parseMyAmritaAttendance(html), { code: 'MYAMRITA_ATTENDANCE_FORMAT' });
  }
});

test('requests a fixed HTTPS origin without redirects and rejects an ignored or invalid term', async () => {
  let calls = 0;
  const client = { get: async (url, options) => {
    calls++;
    assert.equal(url, 'https://students.amrita.edu/client/class-attendance?academic_term_id=' + (calls === 1 ? '11' : '10'));
    assert.equal(options.maxRedirects, 0);
    return { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, data: page() };
  } };
  const data = await readMyAmritaAttendance(client, '11');
  assert.equal(data.selectedTermId, '11');
  assert.ok(Number.isFinite(Date.parse(data.updatedAt)));
  await assert.rejects(readMyAmritaAttendance(client, '10'), { code: 'MYAMRITA_TERM_MISMATCH' });
  await assert.rejects(readMyAmritaAttendance(client, '../index/login'), { code: 'INVALID_TERM' });
  assert.equal(calls, 2);
});

test('distinguishes actual sign-in redirects from upstream failures and redacts transport errors', async () => {
  const use = (status, location) => ({ get: async () => ({ status, headers: { location } }) });
  await assert.rejects(readMyAmritaAttendance(use(302, '/index/signout')), { code: 'MYAMRITA_SIGN_IN_REQUIRED' });
  await assert.rejects(readMyAmritaAttendance(use(302, 'https://unrelated.example/index/signout')), { code: 'MYAMRITA_UNAVAILABLE' });
  await assert.rejects(readMyAmritaAttendance(use(503)), { code: 'MYAMRITA_UNAVAILABLE' });
  const original = Object.assign(new Error('secret-cookie'), { code: 'ETIMEDOUT' });
  await assert.rejects(readMyAmritaAttendance({ get: async () => { throw original; } }), (error) => {
    assert.equal(error.code, 'MYAMRITA_TIMEOUT');
    assert.equal(error.cause, undefined);
    assert.doesNotMatch(error.message, /secret-cookie/);
    return true;
  });
});