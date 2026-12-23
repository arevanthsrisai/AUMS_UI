import { useEffect, useState } from 'react';
import { MyAmritaAttendancePage } from '../pages/MyAmritaAttendancePage';
import { attendanceHeader } from '../lib/myAmritaAttendanceDocument.mjs';
import { MYAMRITA_SYNC_PROTOCOL } from '../lib/myAmritaBookmarklet';
import { parsePastedAttendance } from '../lib/myAmritaSnapshot';
import type { MyAmritaReport } from '../lib/myAmrita';

const PORTAL = 'https://students.amrita.edu';

function parseTransfer(data: unknown, term: unknown): MyAmritaReport {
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
  return { ...parsePastedAttendance(page.innerHTML, ''), updatedAt: new Date().toISOString() };
}

export default function MyAmritaSyncReceiver({ nonce }: { nonce: string }) {
  const [report, setReport] = useState<MyAmritaReport | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    const portal = window.opener;
    if (!portal) {
      setProblem('This browser did not keep the portal and dashboard tabs connected. Use the clipboard fallback.');
      return;
    }
    const post = (type: string) => portal.postMessage({ protocol: MYAMRITA_SYNC_PROTOCOL, nonce, type }, PORTAL);
    const stop = () => { window.removeEventListener('message', receive); window.clearTimeout(timer); };
    const receive = (event: MessageEvent) => {
      if (event.origin !== PORTAL || event.source !== portal || event.data?.protocol !== MYAMRITA_SYNC_PROTOCOL || event.data.nonce !== nonce || event.data.type !== 'attendance') return;
      stop();
      try {
        setReport(parseTransfer(event.data.data, event.data.term));
        post('accepted');
      } catch {
        setProblem('The report did not match the expected attendance format. Try the clipboard fallback.');
        post('rejected');
      }
    };
    window.addEventListener('message', receive);
    const timer = window.setTimeout(() => { stop(); setProblem('No attendance report arrived. Retry from MyAmrita or use the clipboard fallback.'); }, 20_000);
    post('ready');
    return stop;
  }, [nonce]);

  return <main className="mx-auto min-h-dvh max-w-6xl space-y-4 px-4 py-6 sm:px-8">
    <a href="/" className="btn-secondary min-h-[44px]">Back to AUMS UI</a>
    {report ? <MyAmritaAttendancePage report={report} synchronized /> :
      <p role={problem ? 'alert' : 'status'} className="text-sm text-ink-soft">{problem || 'Waiting for the report you approved in MyAmrita…'}</p>}
  </main>;
}
