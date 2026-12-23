import { useRef, useState } from 'react';
import type { MyAmritaReport } from '../lib/myAmrita';

export function MyAmritaSnapshotImport({ onOpen }: { onOpen: (report: MyAmritaReport) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <section className="space-y-2" aria-label="Saved MyAmrita attendance">
    <h2 className="font-display font-bold text-ink">Saved MyAmrita attendance</h2>
    <p className="text-sm text-ink-faint">Open a snapshot exported from your desktop. No connector, account sign-in or upload is needed to view it.</p>
    <button type="button" className="btn-secondary min-h-[44px]" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Opening…' : 'Open attendance snapshot'}</button>
    <input ref={input} type="file" accept=".json,application/json" hidden onChange={async event => {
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