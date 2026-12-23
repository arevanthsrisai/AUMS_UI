import { readProfileIdentity } from '../../../backend/parsers/myAmritaProfileDocument.mjs';
import { readAbsences } from '../../../backend/parsers/myAmritaAbsencesDocument.mjs';

// Serialized as a standalone bookmarklet. Dependencies must be passed explicitly.
function sendReport(destination: string, header: string, protocol: string, profile: typeof readProfileIdentity, absences: typeof readAbsences) {
  const fail = (reason: string) => window.alert(`${reason} Attendance can still be imported via the clipboard fallback.`);
  if (location.origin !== 'https://students.amrita.edu') return fail('Open an official MyAmrita report first.');
  let resource: string, title: string, data: unknown;
  const visible = (el: HTMLElement) => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
  let term = null;
  if (location.pathname === '/client/profile') {
    resource = 'profile';
    data = profile({ visibleOnly: true, includePrivateContact: false })?.profile;
    if (!data) return fail('No supported academic profile found.');
    title = 'the visible academic profile (including name and roll number, excluding photo and contact details)';
  } else if (location.pathname === '/client/class-attendance' || location.pathname === '/client/absent-report') {
    const select = document.querySelector<HTMLSelectElement>('select[name="academic_term_id"]');
    const choice = select && visible(select) ? select.selectedOptions[0] : null;
    term = choice && /^\d{1,16}$/.test(choice.value) ? { id: choice.value, name: choice.textContent?.trim() ?? '' } : null;
    if (location.pathname === '/client/absent-report') {
      resource = 'absences';
      const report = term && absences(term.id, true);
      if (!report) return fail('No supported absence report found for the selected term.');
      data = report.absences;
      title = 'the visible recorded absences (course sections, dates and periods)';
    } else {
      resource = 'attendance';
      const table = document.querySelector<HTMLTableElement>('table#home_tab');
      if (!table || !visible(table) || table.rows.length < 2 || table.rows.length > 251 ||
          [...table.rows[0].cells].map(cell => cell.innerText.trim().replace(/\s+/g, ' ').toLowerCase()).join('|') !== header) return fail('No supported attendance table found.');
      const rows = [...table.rows].slice(1).filter(visible).map(row => [...row.cells].map(cell => visible(cell) ? cell.innerText.trim() : ''));
      if (!rows.length || rows.some(row => row.length !== 10 || row.some(cell => cell.length > 1024))) return fail('No supported attendance rows found.');
      data = rows;
      title = `${rows.length} visible attendance rows`;
    }
  } else return fail('Open Attendance Report, Profile, or Absent Report in MyAmrita first.');
  if (JSON.stringify(data).length > 256_000) return fail('Report is too large.');
  if (!window.confirm(`Send ${title} to ${destination}? It stays in that dashboard tab across reloads until cleared or closed. Nothing is uploaded.`)) return;
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
  const target = window.open(`${destination}/#myamrita-sync=${nonce}`, '_blank');
  if (!target) return fail('The browser blocked the dashboard tab.');
  let sent = false;
  const cleanup = () => { window.removeEventListener('message', receive); window.clearTimeout(timer); };
  const receive = (event: MessageEvent) => {
    if (event.origin !== destination || event.source !== target || event.data?.protocol !== protocol || event.data.nonce !== nonce) return;
    if (!sent && event.data.type === 'ready') {
      sent = true;
      target.postMessage({ protocol, nonce, type: 'report', resource, term, data }, destination);
    } else if (sent && (event.data.type === 'accepted' || event.data.type === 'rejected')) {
      cleanup();
    }
  };
  window.addEventListener('message', receive);
  const timer = window.setTimeout(cleanup, 30_000);
}

export const MYAMRITA_SYNC_PROTOCOL = 'aums-ui:myamrita-sync:2';

export function attendanceBookmarklet(origin: string, header: string) {
  const target = new URL(origin);
  if (target.origin !== origin || (target.protocol !== 'https:' && !(target.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(target.hostname)))) return null;
  return `javascript:void(${encodeURIComponent(`(${sendReport.toString()})(${JSON.stringify(origin)},${JSON.stringify(header)},${JSON.stringify(MYAMRITA_SYNC_PROTOCOL)},(${readProfileIdentity.toString()}),(${readAbsences.toString()}))`)})`;
}
