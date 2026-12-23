import { useEffect, useState } from 'react';
import { MyAmritaAttendancePage } from '../pages/MyAmritaAttendancePage';
import { attendanceHeader } from '../lib/myAmritaAttendanceDocument.mjs';
import { MYAMRITA_SYNC_PROTOCOL } from '../lib/myAmritaBookmarklet';
import { parsePastedAttendance } from '../lib/myAmritaSnapshot';
import type { MyAmritaReport } from '../lib/myAmrita';

const PORTAL = 'https://students.amrita.edu';
const profileLabels = { name: 'Name', rollNumber: 'Roll number', programme: 'Programme', specialization: 'Specialization',
  batch: 'Batch', campus: 'Campus', school: 'School', allotment: 'Allotment' };
type Absences = { courseId: string; dates: { date: string; period: string }[] }[];
type Report = { kind: 'attendance'; attendance: MyAmritaReport } |
  { kind: 'profile'; fields: Record<string, string>; updatedAt: string } |
  { kind: 'absences'; absences: Absences; term: string; updatedAt: string };
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const label = (value: unknown): value is string => typeof value === 'string' && Boolean(value.trim()) && value.length <= 250;

function parseTransfer(data: unknown, term: unknown, updatedAt: string): MyAmritaReport {
  if (!Array.isArray(data) || !data.length || data.length > 250 || !data.every(row =>
    Array.isArray(row) && row.length === 10 && row.every((cell: unknown) => typeof cell === 'string' && cell.length <= 1024))) throw new Error('Invalid rows');
  const table = document.createElement('table');
  table.id = 'home_tab';
  for (const row of [attendanceHeader.split('|'), ...data]) {
    const tr = table.insertRow();
    for (const text of row) {
      const cell = tr.insertCell();
      text.split('\n').forEach((line: string, i: number) => {
        if (i) cell.append(document.createElement('br'));
        cell.append(document.createTextNode(line));
      });
    }
  }
  const page = document.createElement('div');
  if (term && typeof term === 'object' && 'id' in term && 'name' in term &&
      typeof term.id === 'string' && /^\d{1,16}$/.test(term.id) && typeof term.name === 'string' && term.name.trim() && term.name.length <= 250) {
    const select = document.createElement('select');
    select.name = 'academic_term_id';
    const selected = new Option(term.name, term.id, true, true);
    select.append(selected);
    page.append(select);
  }
  page.append(table);
  return { ...parsePastedAttendance(page.innerHTML, ''), updatedAt };
}

function parseReport(resource: unknown, data: unknown, term: unknown, updatedAt: string): Report {
  if (resource === 'attendance') return { kind: resource, attendance: parseTransfer(data, term, updatedAt) };
  if (resource === 'profile' && record(data) && ['name', 'rollNumber', 'programme', 'campus'].every(key => label(data[key]))) {
    const fields: Record<string, string> = {};
    for (const key of Object.keys(profileLabels)) if (label(data[key])) fields[key] = data[key].trim();
    return { kind: resource, fields, updatedAt };
  }
  if (resource === 'absences' && record(term) && typeof term.id === 'string' && /^\d{1,16}$/.test(term.id) && label(term.name) && Array.isArray(data) && data.length <= 250) {
    const seen = new Set<string>();
    const absences = data.map((section: unknown) => {
      if (!record(section) || !label(section.courseId) || seen.has(section.courseId) || !Array.isArray(section.dates) || section.dates.length > 400) throw new Error('Invalid absence section');
      seen.add(section.courseId);
      const dates = section.dates.map((entry: unknown) => {
        if (!record(entry) || typeof entry.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entry.date) ||
            !Number.isFinite(Date.parse(entry.date)) || new Date(entry.date).toISOString().slice(0, 10) !== entry.date ||
            typeof entry.period !== 'string' || !/^\d{1,3}(?:\s*[-–]\s*\d{1,3})?$/.test(entry.period)) throw new Error('Invalid absence date or period');
        return { date: entry.date, period: entry.period };
      });
      return { courseId: section.courseId, dates };
    });
    return { kind: resource, absences, term: term.name, updatedAt };
  }
  throw new Error('Unsupported report');
}

function restore(key: string): Report | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw || raw.length > 300_000) return null;
    const saved = JSON.parse(raw);
    if (saved.version !== 1 || typeof saved.updatedAt !== 'string' || !Number.isFinite(Date.parse(saved.updatedAt))) return null;
    return parseReport(saved.resource, saved.data, saved.term, saved.updatedAt);
  } catch { return null; }
}

export default function MyAmritaSyncReceiver({ nonce }: { nonce: string }) {
  const key = `${MYAMRITA_SYNC_PROTOCOL}:${nonce}`;
  const [report, setReport] = useState<Report | null>(() => restore(key));
  const [storageWarning, setStorageWarning] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    if (report) return;
    const portal = window.opener;
    if (!portal) {
      setProblem('This browser did not keep the portal and dashboard tabs connected. Use the clipboard fallback.');
      return;
    }
    const post = (type: string) => portal.postMessage({ protocol: MYAMRITA_SYNC_PROTOCOL, nonce, type }, PORTAL);
    const stop = () => { window.removeEventListener('message', receive); window.clearTimeout(timer); };
    const receive = (event: MessageEvent) => {
      if (event.origin !== PORTAL || event.source !== portal || event.data?.protocol !== MYAMRITA_SYNC_PROTOCOL || event.data.nonce !== nonce || event.data.type !== 'report') return;
      stop();
      try {
        const { resource, data, term } = event.data;
        const updatedAt = new Date().toISOString();
        const parsed = parseReport(resource, data, term, updatedAt);
        const storedTerm = record(term) && typeof term.id === 'string' && /^\d{1,16}$/.test(term.id) && label(term.name)
          ? { id: term.id, name: term.name } : null;
        const payload = { version: 1, resource: parsed.kind, data: parsed.kind === 'profile' ? parsed.fields : parsed.kind === 'absences' ? parsed.absences : data, term: storedTerm, updatedAt };
        const serialized = JSON.stringify(payload);
        if (serialized.length > 300_000) throw new Error('Report too large');

        try { sessionStorage.setItem(key, serialized); } catch { setStorageWarning(true); }
        setReport(parsed);
        post('accepted');
        window.opener = null;
      } catch {
        setProblem('The report did not match a supported format. For attendance, try the clipboard fallback.');
        post('rejected');
      }
    };
    window.addEventListener('message', receive);
    const timer = window.setTimeout(() => { stop(); setProblem('No report arrived. Retry from MyAmrita with the current bookmark. For attendance, you can use the clipboard fallback.'); }, 20_000);
    post('ready');
    return stop;
  }, [key, nonce, report]);

  return <main className="mx-auto min-h-dvh max-w-6xl space-y-4 px-4 py-6 sm:px-8">
    <div className="flex flex-wrap gap-2">
      <a href="/" className="btn-secondary min-h-[44px]">Back to AUMS UI</a>
      {report && <button type="button" className="btn-secondary min-h-[44px]" onClick={() => {
        try { sessionStorage.removeItem(key); } catch { setProblem('The browser could not clear storage. Close this tab to discard the report.'); return; }
        location.replace('/');
      }}>Clear synced report</button>}
    </div>
    {storageWarning && <p role="status">Storage is unavailable; this copy may not survive a reload.</p>}
    {report && problem && <p role="alert">{problem}</p>}
    {report?.kind === 'attendance' ? <MyAmritaAttendancePage report={report.attendance} synchronized /> : report ?
      <section className="space-y-4">
        <h1 className="font-display text-xl font-bold text-ink">{report.kind === 'profile' ? 'MyAmrita academic profile' : 'MyAmrita recorded absences'}</h1>
        <p className="text-sm text-ink-soft">{report.kind === 'absences' && `${report.term} · `}Synced manually, not live · Last successful sync: {new Date(report.updatedAt).toLocaleString()}</p>
        {report.kind === 'profile' ? <dl className="grid gap-3 sm:grid-cols-2">
          {Object.entries(profileLabels).filter(([key]) => report.fields[key]).map(([key, title]) => <div key={key}><dt className="text-sm text-ink-faint">{title}</dt><dd className="break-words text-ink">{report.fields[key]}</dd></div>)}
        </dl> : <>
          <p className="text-sm text-ink-faint">Only recorded absences are shown. Missing dates do not imply presence.</p>
          {report.absences.every(section => section.dates.length === 0) ? <p>No recorded absences in this report.</p> : report.absences.filter(section => section.dates.length).map(section => <section key={section.courseId}>
            <h2 className="break-words font-semibold">{section.courseId}</h2>
            <ul>{section.dates.map(({ date, period }, i) => <li key={`${date}:${period}:${i}`}>{date} · Period {period}</li>)}</ul>
          </section>)}
        </>}
      </section> :
      <p role={problem ? 'alert' : 'status'} className="text-sm text-ink-soft">{problem || 'Waiting for the report you approved in MyAmrita…'}</p>}
  </main>;
}
