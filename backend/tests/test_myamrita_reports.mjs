import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMyAmritaProfile } from '../parsers/myAmritaProfileServer.js';
import { parseMyAmritaAbsences } from '../parsers/myAmritaAbsencesServer.js';
import { parseMyAmritaAttendance } from '../parsers/myAmritaAttendance.js';

const profilePage = `
  <table>
    <tr><th>Name</th><td>Sample Student</td><th>Roll Number</th><td>AB.SC.U4CSE24001</td></tr>
    <tr><th>Program</th><td>B.Tech Computer Science</td><th>Campus</th><td>Amritapuri</td></tr>
    <tr><th>School</th><td>School of Computing</td><th>Batch</th><td>2024</td></tr>
    <tr><th>Application No</th><td>APP-123</td><th>Mobile Number</th><td>9999999999</td></tr>
    <tr><th>Email</th><td>student@example.com</td><th>Guardian Name</th><td>Private Person</td></tr>
  </table>`;

test('profile parser returns only the academic allowlist, never contact details', () => {
  const { profile } = parseMyAmritaProfile(profilePage);
  assert.deepEqual(profile, {
    name: 'Sample Student',
    rollNumber: 'AB.SC.U4CSE24001',
    programme: 'B.Tech Computer Science',
    campus: 'Amritapuri',
    school: 'School of Computing',
    batch: '2024',
  });
  assert.equal('email' in profile, false);
  assert.equal('phone' in profile, false);
  assert.equal('applicationNumber' in profile, false);
  assert.equal('guardian' in profile, false);
});

test('profile parser rejects unrecognized pages', () => {
  assert.throws(() => parseMyAmritaProfile('<table><tr><td>Sign in</td></tr></table>'), { code: 'MYAMRITA_PROFILE_FORMAT' });
});

const absencesPage = (rows = '') => `
  <select name="academic_term_id">
    <option value="15">2025-26 Odd Sem</option>
    <option value="16" selected>2026-27 Even Sem</option>
  </select>
  <table>
    <tr>
      <th>Sl No</th><th>Class Name</th><th>Course</th><th>Faculty</th><th>Absent Dates</th>
    </tr>
    ${rows}
  </table>`;

const rowWithDates = `
  <tr>
    <td>1</td>
    <td>SECTION.A.CSE101</td>
    <td>CSE101<br>Intro to Computing</td>
    <td>Teacher A</td>
    <td>
      <table>
        <tr><th>Sl No</th><th>Date</th><th>Period</th></tr>
        <tr><td>1</td><td>2026-08-10</td><td>2</td></tr>
        <tr><td>2</td><td>2026-08-12</td><td>1-3</td></tr>
      </table>
    </td>
  </tr>`;

test('absences parser reads direct course rows and extracts nested date records', () => {
  const parsed = parseMyAmritaAbsences(absencesPage(rowWithDates), '16');
  assert.equal(parsed.selectedTermId, '16');
  assert.deepEqual(parsed.absences, [
    {
      courseId: 'SECTION.A.CSE101',
      dates: [
        { date: '2026-08-10', period: '2' },
        { date: '2026-08-12', period: '1-3' },
      ],
    },
  ]);
});

test('absences parser reports empty terms and rejects a wrong term', () => {
  const empty = parseMyAmritaAbsences(absencesPage('<tr><td colspan="5">No records found.</td></tr>'), '16');
  assert.deepEqual(empty.absences, []);
  assert.throws(() => parseMyAmritaAbsences(absencesPage(rowWithDates), '15'), { code: 'MYAMRITA_ABSENCES_TERM_MISMATCH' });
  assert.throws(() => parseMyAmritaAbsences('<form>Sign in</form>', '16'), { code: 'MYAMRITA_ABSENCES_TERM_MISMATCH' });
});

test('absences parser supports reading the selected term when no term is supplied', () => {
  const parsed = parseMyAmritaAbsences(absencesPage(rowWithDates));
  assert.equal(parsed.selectedTermId, '16');
  assert.equal(parsed.absences.length, 1);
});

const attendanceEmptyTerm = `
  <select name="academic_term_id">
    <option value="15">2024 -25 Term 3 (ASB Only)</option>
    <option value="16" selected>2026-27 Even Sem</option>
  </select>
  <p>No attendance table is rendered for this selected term.</p>`;

test('attendance parser treats a selected-term page without a table as an empty report', () => {
  const parsed = parseMyAmritaAttendance(attendanceEmptyTerm);
  assert.equal(parsed.selectedTermId, '16');
  assert.deepEqual(parsed.terms, [
    { id: '15', name: '2024 -25 Term 3 (ASB Only)' },
    { id: '16', name: '2026-27 Even Sem' },
  ]);
  assert.deepEqual(parsed.subjects, []);
});
