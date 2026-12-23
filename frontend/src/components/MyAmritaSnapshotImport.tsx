import { useRef, useState } from 'react';
import { OFFICIAL_ATTENDANCE, OFFICIAL_LOGIN, type MyAmritaReport } from '../lib/myAmrita';

export function MyAmritaSnapshotImport({ onOpen }: { onOpen: (report: MyAmritaReport) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <section className="space-y-3" aria-label="MyAmrita attendance">
    <h2 className="font-display font-bold text-ink">MyAmrita</h2>
    <p className="text-sm text-ink-faint">Sign in on the official site for live data. AUMS UI does not connect to your MyAmrita account.</p>
    <div className="flex flex-wrap gap-2">
      <a className="btn-secondary min-h-[44px]" href={OFFICIAL_LOGIN} target="_blank" rel="noopener noreferrer">Open official MyAmrita</a>
      <button type="button" className="btn-secondary min-h-[44px]" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Opening…' : 'Open saved report'}</button>
    </div>
    <details className="text-sm text-ink-soft">
      <summary className="cursor-pointer py-2 font-medium">How to save an attendance report</summary>
      <p>On a desktop browser, open the <a className="underline" href={OFFICIAL_ATTENDANCE} target="_blank" rel="noopener noreferrer">official Attendance Report</a> and choose a term. Use the browser's Save page as menu and select HTML only. Open the HTML here or transfer it privately to your phone. Existing AUMS UI JSON snapshots also work. Nothing is uploaded.</p>
    </details>
    <input ref={input} type="file" accept=".html,.htm,.json,text/html,application/json" hidden onChange={async event => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;
      setBusy(true);
      setError('');
      try {
        const { openAttendanceSnapshot } = await import('../lib/myAmritaSnapshot');
        onOpen(await openAttendanceSnapshot(file));
      } catch (error) { setError(error instanceof Error ? error.message : 'Could not open the snapshot.'); }
      finally { setBusy(false); }
    }} />
    {error && <p role="alert" className="break-words text-sm text-rose-600 dark:text-rose-400">{error}</p>}
  </section>;
}