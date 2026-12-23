import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { AttendanceCalendar } from '../components/AttendanceCalendar';
import { Card } from '../components/ui/Card';
import { Skeleton } from '../components/ui/Skeleton';
import { absenceCalendar } from '../lib/myAmritaCalendar';
import { readMyAmritaAbsences, readMyAmritaReport, type ConnectorStage, type MyAmritaReport } from '../lib/myAmrita';

export function MyAmritaCalendarPage() {
  const [report, setReport] = useState<MyAmritaReport>();
  const [calendar, setCalendar] = useState<ReturnType<typeof absenceCalendar>>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [stage, setStage] = useState<ConnectorStage>('checking');
  const controller = useRef<AbortController>();

  const load = useCallback(async (term?: string, interactive = false) => {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError('');
    setNeedsSignIn(false);
    setStage('checking');
    setCalendar(undefined);
    try {
      const next = await readMyAmritaReport({ term, interactive, onStage: setStage, signal: abort.signal });
      setReport(next);
      const entries = await readMyAmritaAbsences(next.selectedTermId, abort.signal);
      setCalendar(absenceCalendar(entries, next.subjects));
    } catch (error) {
      if (abort.signal.aborted) return;
      const signIn = (error as { code?: string })?.code === 'SIGN_IN_REQUIRED';
      if (signIn) setReport(undefined);
      setNeedsSignIn(signIn);
      setError(error instanceof Error ? error.message : 'Could not load the MyAmrita calendar.');
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => controller.current?.abort();
  }, [load]);

  return <div className="space-y-6">
    <Card className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h2 className="flex items-center gap-2 font-display text-xl font-bold text-ink"><CalendarDays className="h-6 w-6 text-brand-500" /> Attendance Calendar</h2>
        <p className="text-sm text-ink-faint">MyAmrita · Recorded absences only. Blank days do not indicate presence or no classes.</p>
      </div>
      <div className="flex w-full flex-wrap gap-2 sm:w-auto">
        {report && <select value={report.selectedTermId} disabled={busy} onChange={e => void load(e.target.value)} className="input min-w-0 max-w-full flex-1 sm:w-auto" aria-label="MyAmrita calendar term">
          {report.terms.map(term => <option key={term.id} value={term.id}>{term.name}</option>)}
        </select>}
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => void load(report?.selectedTermId, needsSignIn)}>{needsSignIn ? 'Connect MyAmrita' : 'Refresh'}</button>
      </div>
      {busy && <p role="status" className="basis-full text-sm text-ink-soft">{stage === 'sign-in' ? 'Complete sign-in in the official MyAmrita tab.' : stage === 'consent' ? 'Approve sharing in the connector tab.' : 'Loading MyAmrita calendar…'}</p>}
      {error && <p role="alert" className="basis-full text-sm text-rose-600 dark:text-rose-400">{error}</p>}
    </Card>
    {busy ? <Skeleton className="h-72" /> : calendar && <Card>
      {!calendar.initialMonth && <p className="mb-4 text-sm text-ink-faint">The official report lists no absences for this term.</p>}
      <AttendanceCalendar key={report?.selectedTermId} visibleEvents={calendar.events} initialMonth={calendar.initialMonth} absencesOnly />
    </Card>}
  </div>;
}