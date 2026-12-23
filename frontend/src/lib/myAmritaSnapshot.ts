import type { MyAmritaReport } from './myAmrita';
import { attendanceHeader, readAttendanceDocument, readAttendanceTable } from './myAmritaAttendanceDocument.mjs';

const FORMAT = 'aums-ui:myamrita-attendance:1';
const MAX_BYTES = 256 * 1024;
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const label = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 250;
const PASTED_TERM = 'clipboard';
const termId = (value: unknown): value is string => typeof value === 'string' && (value === PASTED_TERM || /^\d{1,16}$/.test(value));
const count = (value: unknown): value is number | null => value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
const invalid = () => new Error('This is not a valid AUMS UI attendance snapshot. Export a new copy from the MyAmrita attendance page.');

export function parseAttendanceSnapshot(text: string): MyAmritaReport {
  let data: unknown;
  if (text.length > MAX_BYTES) throw invalid();
  try { data = JSON.parse(text); } catch { throw invalid(); }
  if (!isRecord(data) || data.format !== FORMAT || !isRecord(data.report)) throw invalid();
  const { selectedTermId, terms, updatedAt, subjects } = data.report;
  if (!termId(selectedTermId) || (updatedAt !== null && (typeof updatedAt !== 'string' || updatedAt.length > 40 || !Number.isFinite(Date.parse(updatedAt)))) ||
      !Array.isArray(terms) || terms.length !== 1 || !isRecord(terms[0]) || terms[0].id !== selectedTermId || !label(terms[0].name) ||
      !Array.isArray(subjects) || subjects.length > 250) throw invalid();
  const ids = new Set<string>();
  const cleaned = subjects.map((item: unknown): MyAmritaReport['subjects'][number] => {
    if (!isRecord(item)) throw invalid();
    const { courseId, className, courseCode, name, faculty, totalClasses, attendedClasses, dutyLeave, absent, attendance, medicalLeave } = item;
    if (!label(courseId) || ids.has(courseId) || !label(className) || !label(courseCode) || !label(name) ||
        !Array.isArray(faculty) || faculty.length > 20 || !faculty.every(label) ||
        !count(totalClasses) || !count(attendedClasses) || !count(dutyLeave) || !count(absent) || !count(medicalLeave) ||
        (attendance !== null && (typeof attendance !== 'number' || !Number.isFinite(attendance) || attendance < 0 || attendance > 100))) throw invalid();
    ids.add(courseId);
    return { courseId, className, courseCode, name, faculty, totalClasses, attendedClasses, dutyLeave, absent, attendance, medicalLeave };
  });
  return { selectedTermId, terms: [{ id: selectedTermId, name: terms[0].name }], updatedAt, subjects: cleaned };
}

export function parsePastedAttendance(html: string, plain: string): MyAmritaReport {
  const invalidPaste = () => new Error('No complete attendance table found. Copy the column headings and all rows from the MyAmrita Attendance Report, then paste again. If copy loses the columns, open a saved HTML report instead.');
  const fragment = document.createElement('template');
  if (html.length > MAX_HTML_BYTES || plain.length > MAX_BYTES) throw invalidPaste();
  fragment.innerHTML = html;
  const full = readAttendanceDocument(fragment.content);
  if ('success' in full) {
    return parseAttendanceSnapshot(JSON.stringify({ format: FORMAT, report: { ...full, terms: full.terms.filter(term => term.id === full.selectedTermId) } }));
  }
  const matching = [...fragment.content.querySelectorAll('table')].filter(table =>
    [...(table.rows[0]?.cells ?? [])].map(cell => cell.textContent?.trim().replace(/\s+/g, ' ').toLowerCase()).join('|') === attendanceHeader);
  if (matching.length > 1) throw invalidPaste();
  let subjects = matching.length === 1 ? readAttendanceTable(matching[0], { flattened: true }) : null;
  if (!subjects?.length) {
    const text = plain.replace(/\r\n?/g, '\n');
    const lines = text.split('\n');
    const header = lines.findIndex(line => line.split('\t').map(cell => cell.trim().toLowerCase()).join('|') === attendanceHeader);
    if (header < 0) throw invalidPaste();
    const rows = lines.slice(header + 1).join('\n').trim().split(/\n(?=\d+\t)/);
    if (rows.length > 250) throw invalidPaste();
    const table = document.createElement('table');

    const head = table.insertRow();
    for (const cell of attendanceHeader.split('|')) head.insertCell().textContent = cell;
    for (const row of rows) {
      const cells = row.split('\t');
      if (cells.length !== 10 || cells.slice(4).some((cell, i) => !(i === 4 ? /^\d+(?:\.\d+)?\s*%?$/ : /^\d+$/).test(cell.trim()))) throw invalidPaste();
      const tr = table.insertRow();
      for (const cell of cells) tr.insertCell().textContent = cell;
    }
    subjects = readAttendanceTable(table, { flattened: true });
  }
  if (!subjects?.length) throw invalidPaste();
  const report = { selectedTermId: PASTED_TERM, terms: [{ id: PASTED_TERM, name: 'Term not included in clipboard' }], updatedAt: null, subjects };
  return parseAttendanceSnapshot(JSON.stringify({ format: FORMAT, report }));
}

export async function openAttendanceSnapshot(file: File) {
  if (/\.html?$/i.test(file.name)) {
    if (file.size > MAX_HTML_BYTES) throw new Error('This HTML file is too large. Save just the official Attendance Report as HTML.');
    // Template documents are inert. Never attach this fragment to the page or
    // fetch anything in it; only read the expected attendance table as text.
    const page = document.createElement('template');
    page.innerHTML = await file.text();
    const report = readAttendanceDocument(page.content);
    page.content.replaceChildren();
    const term = 'success' in report ? report.terms.find(item => item.id === report.selectedTermId) : undefined;
    if (!term || !('success' in report)) throw new Error('No supported MyAmrita attendance report was found. Open Attendance Report, choose a term, then save that page as HTML.');
    return parseAttendanceSnapshot(JSON.stringify({ format: FORMAT, report: { ...report, terms: [term] } }));
  }
  if (file.size > MAX_BYTES) throw invalid();
  return parseAttendanceSnapshot(await file.text());
}

export function downloadAttendanceSnapshot(report: MyAmritaReport) {
  const selected = report.terms.find(term => term.id === report.selectedTermId);
  const text = JSON.stringify({ format: FORMAT, report: { ...report, terms: selected ? [selected] : [] } });
  const clean = parseAttendanceSnapshot(text);
  const blob = new Blob([JSON.stringify({ format: FORMAT, report: clean })], { type: 'application/json' });
  if (blob.size > MAX_BYTES) throw invalid();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `myamrita-attendance${clean.updatedAt ? `-${clean.updatedAt.slice(0, 10)}` : ''}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}