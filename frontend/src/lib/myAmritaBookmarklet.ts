// Serialized as a standalone bookmarklet. Keep all dependencies in its parameters
// or inside this function; never read cookies, storage, form fields other than
// the visible academic-term selector, or any markup outside the attendance table.
function sendAttendance(destination: string, header: string, protocol: string) {
  const fail = (reason: string) => window.alert(`${reason} You can still copy the table and use Paste attendance table in AUMS UI.`);
  if (location.origin !== 'https://students.amrita.edu' || location.pathname !== '/client/class-attendance') {
    return window.alert('Open your official MyAmrita Attendance Report and select a term first.');
  }
  const table = document.querySelector<HTMLTableElement>('table#home_tab');
  const visible = (el: HTMLElement) => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
  if (!table || !visible(table) || table.rows.length < 2 || table.rows.length > 251 ||
      [...table.rows[0].cells].map(cell => cell.innerText.trim().replace(/\s+/g, ' ').toLowerCase()).join('|') !== header) {
    return fail('No supported attendance table found.');
  }
  const data = [...table.rows].slice(1).filter(visible).map(row => [...row.cells].map(cell => visible(cell) ? cell.innerText.trim() : ''));
  if (!data.length || data.some(row => row.length !== 10 || row.some(cell => cell.length > 1024))) return fail('No supported attendance rows found.');
  const select = document.querySelector<HTMLSelectElement>('select[name="academic_term_id"]');
  const choice = select && visible(select) ? select.selectedOptions[0] : null;
  const term = choice && /^\d{1,16}$/.test(choice.value) ? { id: choice.value, name: choice.textContent?.trim() ?? '' } : null;
  if (!window.confirm(`Send ${data.length} visible attendance rows to ${destination}? The dashboard receives only this report, not your login or cookies. Nothing is uploaded.`)) return;
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
  const target = window.open(`${destination}/#myamrita-sync=${nonce}`, '_blank');
  if (!target) return fail('The browser blocked the dashboard tab.');
  let sent = false;
  const cleanup = () => { window.removeEventListener('message', receive); window.clearTimeout(timer); };
  const receive = (event: MessageEvent) => {
    if (event.origin !== destination || event.source !== target || event.data?.protocol !== protocol || event.data.nonce !== nonce) return;
    if (!sent && event.data.type === 'ready') {
      sent = true;
      target.postMessage({ protocol, nonce, type: 'attendance', term, data }, destination);
    } else if (sent && (event.data.type === 'accepted' || event.data.type === 'rejected')) {
      cleanup();
    }
  };
  window.addEventListener('message', receive);
  const timer = window.setTimeout(cleanup, 30_000);
}

export const MYAMRITA_SYNC_PROTOCOL = 'aums-ui:myamrita-sync:1';

export function attendanceBookmarklet(origin: string, header: string) {
  const target = new URL(origin);
  if (target.origin !== origin || (target.protocol !== 'https:' && !(target.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(target.hostname)))) return null;
  return `javascript:void(${encodeURIComponent(`(${sendAttendance.toString()})(${JSON.stringify(origin)},${JSON.stringify(header)},${JSON.stringify(MYAMRITA_SYNC_PROTOCOL)})`)})`;
}
