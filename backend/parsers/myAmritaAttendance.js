import { load } from 'cheerio';

const headers = ['sl no', 'class name', 'course', 'faculty', 'total', 'present', 'duty leave', 'absent', 'percentage', 'medical'];
const clean = (value) => value.replace(/\s+/g, ' ').trim();
const text = ($, node) => clean($(node).text());
const termId = /^\d{1,16}$/;

function lines($, node) {
  const cell = $(node).clone();
  cell.find('br').replaceWith('\n');
  return cell.text().split('\n').map(clean).filter(Boolean);
}

function count(value) {
  if (!/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

function percent(value) {
  if (!/^\d+(?:\.\d+)?\s*%?$/.test(value)) return null;
  const n = Number(value.replace(/%$/, ''));
  return n <= 100 ? n : null;
}

function invalid() {
  return Object.assign(new Error('MyAmrita returned an unrecognized attendance page.'), { code: 'MYAMRITA_ATTENDANCE_FORMAT' });
}

export function parseMyAmritaAttendance(html) {
  const $ = load(html);
  const select = $('select[name="academic_term_id"]');
  const table = $('table#home_tab');
  if (select.length !== 1 || table.length > 1) throw invalid();

  const terms = [];
  const ids = new Set();
  let selectedTermId = null;
  for (const option of select.find('option').toArray()) {
    const id = $(option).attr('value') ?? '';
    const name = text($, option);
    if (!termId.test(id) || !name) continue;
    if (ids.has(id)) throw invalid();
    ids.add(id);
    terms.push({ id, name });
    if ($(option).attr('selected') !== undefined) {
      if (selectedTermId) throw invalid();
      selectedTermId = id;
    }
  }
  if (!terms.length) throw invalid();

  // Some valid terms (for example ASB-only terms, or terms before the
  // student's attendance history) render the selected-term page without an
  // attendance table. That is an empty report, not an authentication or
  // layout failure — the login/unrecognized pages fail the select check above.
  if (table.length === 0) return { terms, selectedTermId, subjects: [] };

  const rows = table.find('tr').toArray();
  const cells = (row) => $(row).children('td, th').toArray();
  const columns = cells(rows.shift()).map((node) => text($, node).toLowerCase());
  if (columns.length !== headers.length || headers.some((header, index) => columns[index] !== header)) throw invalid();

  const subjects = [];
  const courseIds = new Set();
  for (const row of rows) {
    const items = cells(row);
    if (items.length === 1 && $(items[0]).attr('colspan') === String(headers.length) && /^(no (?:attendance |class )?(?:records?|data)(?: found| available)?)[.!]?$/i.test(text($, items[0]))) {
      if (rows.length !== 1) throw invalid();
      continue;
    }
    if (items.length !== headers.length) throw invalid();
    const className = text($, items[1]);
    const [courseCode, ...nameParts] = lines($, items[2]);
    if (!className || !courseCode || !nameParts.length || courseIds.has(className)) throw invalid();
    courseIds.add(className);
    const totalClasses = count(text($, items[4]));
    const present = count(text($, items[5]));
    const dutyLeave = count(text($, items[6]));
    const absent = count(text($, items[7]));
    const attendance = percent(text($, items[8]));
    const medicalLeave = count(text($, items[9]));
    subjects.push({
      courseId: className,
      className,
      courseCode,
      name: nameParts.join(' '),
      faculty: lines($, items[3]),
      totalClasses,
      attendedClasses: present,
      dutyLeave,
      absent,
      attendance,
      medicalLeave,
    });
  }
  return { terms, selectedTermId, subjects };
}
