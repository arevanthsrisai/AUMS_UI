import { useCallback, useEffect, useRef, useState } from 'react';
import { Card } from '../components/ui/Card';
import { ProgressRing } from '../components/ui/ProgressRing';
import { Badge } from '../components/ui/Badge';
import { readMyAmritaAbsences, readMyAmritaReport, type ConnectorStage, type MyAmritaAbsence, type MyAmritaReport } from '../lib/myAmrita';

export function MyAmritaAttendancePage({ initial, snapshot = false }: { initial: MyAmritaReport | null; snapshot?: boolean }) {
  const [report, setReport] = useState<MyAmritaReport | null>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const [stage, setStage] = useState<ConnectorStage>('checking');
  const [absenceReport, setAbsenceReport] = useState<{ term: string; entries: MyAmritaAbsence[] }>();
  const [absenceError, setAbsenceError] = useState('');
  const [exportError, setExportError] = useState('');
  const [loadingAbsences, setLoadingAbsences] = useState(false);
  const absenceController = useRef<AbortController | null>(null);
  const latest = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const load = useCallback(async (term?: string, interactive = false) => {
    controller.current?.abort();
    const cancel = new AbortController();
    controller.current = cancel;
    const request = ++latest.current;
    setBusy(true);
    setError('');
    setCode('');
    setStage('checking');
    setAbsenceReport(undefined);
    setAbsenceError('');
    try {
      const next = await readMyAmritaReport({ interactive, term, onStage: setStage, signal: cancel.signal });
      if (latest.current === request) setReport(next);
    } catch (error) {
      if (latest.current !== request) return;
      const code = (error as { code?: string })?.code;
      if (!code || ['SIGN_IN_REQUIRED', 'MISSING', 'NOT_AUTHORIZED'].includes(code)) setReport(null);
      setCode(code ?? '');
      setError(error instanceof Error ? error.message : 'Could not read MyAmrita attendance.');
    } finally {
      if (latest.current === request) setBusy(false);
    }
  }, []);
  useEffect(() => {
    if (!snapshot && (!initial || Date.now() - Date.parse(initial.updatedAt) > 5_000)) void load();
    return () => { latest.current++; controller.current?.abort(); absenceController.current?.abort(); };
  }, [initial, load, snapshot]);

  const loadAbsences = async (term: string) => {
    const cancel = new AbortController();
    absenceController.current = cancel;
    setLoadingAbsences(true);
    setAbsenceError('');
    try { setAbsenceReport({ term, entries: await readMyAmritaAbsences(term, cancel.signal) }); }
    catch (error) {
      if (!cancel.signal.aborted) setAbsenceError(error instanceof Error ? error.message : 'Could not read recorded absences.');
    } finally {
      if (!cancel.signal.aborted) setLoadingAbsences(false);
    }
  };

  return <div className="space-y-6">
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="font-display text-xl font-bold text-ink">MyAmrita attendance</h2>
          <p className="text-sm text-ink-faint">{report ? `${snapshot ? 'Saved snapshot · Recorded' : 'Last successful update'}: ${new Date(report.updatedAt).toLocaleString()}` : 'Source: official Student Portal'}</p>
        </div>
        {snapshot ? <p className="text-sm font-medium text-ink-soft">{report?.terms[0]?.name} · Not live</p> : <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          {report && <select className="input min-w-0 max-w-full flex-1 sm:w-auto" aria-label="MyAmrita academic term" disabled={busy || loadingAbsences} value={report.selectedTermId} onChange={e => void load(e.target.value)}>
            {report.terms.map(term => <option key={term.id} value={term.id}>{term.name}</option>)}
          </select>}
          <button type="button" className="btn-secondary min-h-[44px]" disabled={busy || loadingAbsences} onClick={() => void load(report?.selectedTermId, code === 'SIGN_IN_REQUIRED')}>
            {busy ? 'Loading…' : code === 'SIGN_IN_REQUIRED' ? 'Connect MyAmrita' : 'Refresh'}
          </button>
        </div>}
      </div>
      <p className="text-xs text-ink-faint">{snapshot ? 'This copy does not refresh. Open a newer snapshot to see updated attendance.' : 'Percentages come directly from MyAmrita. The absent report lists absences only, not daily presence or leave credits.'}</p>
      {report && !snapshot && <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary min-h-[44px] text-sm" disabled={busy || loadingAbsences} onClick={() => void loadAbsences(report.selectedTermId)}>{loadingAbsences ? 'Reading absent report…' : 'Load absence dates'}</button>
        <button type="button" className="btn-secondary min-h-[44px] text-sm" disabled={busy} onClick={async () => {
          setExportError('');
          try { (await import('../lib/myAmritaSnapshot')).downloadAttendanceSnapshot(report); }
          catch { setExportError('Could not save this attendance snapshot. Refresh the report and try again.'); }
        }}>Save attendance snapshot</button>
      </div>}
      {exportError && <p className="text-sm text-rose-600 dark:text-rose-400" role="alert">{exportError}</p>}
      {absenceError && <p className="text-sm text-rose-600 dark:text-rose-400" role="alert">{absenceError}</p>}
      {busy && stage !== 'checking' && <p role="status" className="text-sm text-ink-soft">{stage === 'sign-in' ? 'Complete official MyAmrita sign-in in the other tab.' : 'Allow attendance sharing in the connector tab.'}</p>}
      {error && <div role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</div>}
    </Card>
    {report?.subjects.length === 0 && <Card>No attendance records for this term.</Card>}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {report?.subjects.map(subject => {
        const dates = absenceReport?.term === report.selectedTermId ? absenceReport?.entries.find(entry => entry.courseId === subject.courseId)?.dates : undefined;
        return <Card key={subject.courseId} className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-mono text-sm font-semibold text-brand-500">{subject.courseCode}</p>
            <h3 className="font-semibold text-ink">{subject.name}</h3>
            <p className="break-words text-xs text-ink-faint">{subject.className}</p>
          </div>
          {subject.totalClasses !== 0 && subject.attendance !== null && <ProgressRing value={subject.attendance} size={56} stroke={5} label={subject.courseCode} />}
        </div>
        {subject.faculty.length > 0 && <p className="text-sm text-ink-soft">{subject.faculty.join(' · ')}</p>}
        {subject.totalClasses === 0 ? <p className="text-sm text-ink-soft">No classes conducted yet.</p> : <div className="flex flex-wrap gap-2">
          {subject.attendance === null && <Badge tone="neutral">Percentage unavailable</Badge>}
          {([['Total', subject.totalClasses], ['Present', subject.attendedClasses], ['Absent', subject.absent], ['Duty leave', subject.dutyLeave], ['Medical leave', subject.medicalLeave]] as const).map(([label, value]) =>
            <Badge key={label} tone="neutral">{label}: {value ?? '—'}</Badge>)}
        </div>}
        {dates?.length ? <details className="text-sm text-ink-soft">
          <summary className="cursor-pointer">Recorded absences ({dates.length})</summary>
          <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto">{dates.map(({ date, period }, index) => <li key={`${date}:${period}:${index}`}><time dateTime={date}>{date}</time> · Period {period}</li>)}</ul>
        </details> : dates && <p className="text-xs text-ink-faint">No absences listed for this course.</p>}
      </Card>;
      })}
    </div>
  </div>;
}