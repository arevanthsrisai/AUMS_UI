import type { MyAmritaReport } from './myAmrita';

const FORMAT = 'aums-ui:myamrita-attendance:1';
const MAX_BYTES = 256 * 1024;
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const label = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 250;
const termId = (value: unknown): value is string => typeof value === 'string' && /^\d{1,16}$/.test(value);
const count = (value: unknown): value is number | null => value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
const invalid = () => new Error('This is not a valid AUMS UI attendance snapshot. Export a new copy from the MyAmrita attendance page.');

export function parseAttendanceSnapshot(text: string): MyAmritaReport {
  let data: unknown;
  if (text.length > MAX_BYTES) throw invalid();
  try { data = JSON.parse(text); } catch { throw invalid(); }
  if (!isRecord(data) || data.format !== FORMAT || !isRecord(data.report)) throw invalid();
  const { selectedTermId, terms, updatedAt, subjects } = data.report;
  if (!termId(selectedTermId) || typeof updatedAt !== 'string' || updatedAt.length > 40 || !Number.isFinite(Date.parse(updatedAt)) ||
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

export async function openAttendanceSnapshot(file: File) {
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
  link.download = `myamrita-attendance-${clean.updatedAt.slice(0, 10)}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}