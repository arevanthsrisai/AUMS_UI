/**
 * MyAmrita connection and data UI.
 *
 * Progress states (user-visible):
 *   disconnected   → "Connect MyAmrita" button
 *   connecting     → "Connecting to MyAmrita..."
 *   signing-in     → "Sign in with your Microsoft account."
 *   waiting-mfa    → "Waiting for Microsoft Authenticator approval."
 *   mfa-number     → "Enter the displayed number: N"  (N from Microsoft)
 *   success        → "Authentication successful. Retrieving academic information..."
 *   connected      → "Connected successfully." + data + last-updated timestamp
 *   expired        → "MyAmrita session expired. Please sign in again."
 *
 * No Microsoft credentials or MFA codes are collected by this component.
 * The user signs in on Microsoft's official interface in a Playwright
 * browser window controlled by the backend.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Card } from './ui/Card';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import {
  myAmritaConnect,
  myAmritaAuthStatus,
  myAmritaComplete,
  myAmritaDisconnect,
  myAmritaAttendance,
  myAmritaProfile,
  myAmritaAbsences,
  type MyAmritaAttendanceData,
  type MyAmritaProfileData,
  type MyAmritaAbsencesData,
} from '../lib/myAmritaApi';

type ConnectionPhase =
  | 'disconnected'
  | 'connecting'
  | 'signing-in'
  | 'waiting-mfa'
  | 'mfa-number'
  | 'success'
  | 'connected'
  | 'expired'
  | 'error';

interface MyAmritaConnectionProps {
  sessionId: string;
  onConnected?: () => void;
  onDisconnect?: () => void;
}

const PHASE_LABELS: Record<string, string> = {
  disconnected: 'Connect MyAmrita',
  connecting: 'Connecting to MyAmrita…',
  'signing-in': 'Sign in with your Microsoft account.',
  'waiting-mfa': 'Waiting for Microsoft Authenticator approval.',
  'mfa-number': 'Enter the displayed number in your Microsoft Authenticator app.',
  success: 'Authentication successful. Retrieving academic information…',
  connected: 'Connected successfully.',
  expired: 'MyAmrita session expired. Please sign in again.',
  error: 'Connection failed. Please try again.',
};

export function MyAmritaConnection({ sessionId, onConnected, onDisconnect }: MyAmritaConnectionProps) {
  const [phase, setPhase] = useState<ConnectionPhase>('disconnected');
  const [mfaNumber, setMfaNumber] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attendance, setAttendance] = useState<MyAmritaAttendanceData | null>(null);
  const [profile, setProfile] = useState<MyAmritaProfileData | null>(null);
  const [absences, setAbsences] = useState<MyAmritaAbsencesData | null>(null);
  const [absencesTerm, setAbsencesTerm] = useState<string | null>(null);

  const pollControllerRef = useRef<AbortController | null>(null);
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const authSessionIdRef = useRef<string | null>(null);

  const stopPolling = useCallback(() => {
    pollControllerRef.current?.abort();
    pollControllerRef.current = null;
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
  }, []);

  const reset = useCallback(() => {
    stopPolling();
    setPhase('disconnected');
    setMfaNumber(null);
    setError(null);
    setAttendance(null);
    setProfile(null);
    setAbsences(null);
    setAbsencesTerm(null);
    authSessionIdRef.current = null;
  }, [stopPolling]);

  const handleConnect = useCallback(async () => {
    setError(null);
    setBusy(true);
    setPhase('connecting');
    try {
      const result = await myAmritaConnect(new AbortController());
      if (!result.success || !result.sessionId) {
        setPhase('error');
        setError(result.error || 'Failed to start MyAmrita connection.');
        return;
      }
      authSessionIdRef.current = result.sessionId;
      setPhase('signing-in');

      // Start polling auth status.
      pollControllerRef.current = new AbortController();
      let consecutiveErrors = 0;
      const poll = async () => {
        try {
          const status = await myAmritaAuthStatus(authSessionIdRef.current!, pollControllerRef.current!);
          consecutiveErrors = 0;

          if (status.phase === 'complete') {
            stopPolling();
            setPhase('success');
            try {
              const complete = await myAmritaComplete(authSessionIdRef.current!, new AbortController());
              if (complete.success) {
                setPhase('connected');
                onConnected?.();
                await loadAllData();
              } else {
                setPhase('error');
                setError(complete.error || 'Failed to complete MyAmrita connection.');
              }
            } catch (err: any) {
              setPhase('error');
              setError(err?.message || 'Failed to complete MyAmrita connection.');
            }
            return;
          }

          if (status.phase === 'failed' || status.phase === 'not_found' || status.phase === 'timeout') {
            stopPolling();
            setPhase('error');
            setError(status.error || 'Authentication failed.');
            return;
          }

          // Update MFA-specific UI.
          if (status.phase === 'waiting_mfa') {
            setPhase('waiting-mfa');
            setMfaNumber(null);
          } else if (status.phase === 'mfa_number_matching') {
            setPhase('mfa-number');
            if (status.mfaNumber) setMfaNumber(status.mfaNumber);
          } else if (status.phase === 'in_progress' || status.phase === 'on_login_page') {
            setPhase('signing-in');
          }
        } catch (err: any) {
          consecutiveErrors++;
          if (consecutiveErrors > 3) {
            stopPolling();
            setPhase('error');
            setError('Lost connection to the authentication service.');
          }
        }
      };

      poll();
      pollIntervalRef.current = setInterval(poll, 1500);
    } catch (err: any) {
      setPhase('error');
      setError(err?.message || 'Unable to start MyAmrita connection.');
    } finally {
      setBusy(false);
    }
  }, [stopPolling, onConnected]);

  const loadAllData = useCallback(async () => {
    try {
      // Fetch all three reports concurrently.
      const [attResult, profResult] = await Promise.allSettled([
        myAmritaAttendance(sessionId, new AbortController()),
        myAmritaProfile(sessionId, new AbortController()),
      ]);

      if (attResult.status === 'fulfilled') setAttendance(attResult.value);
      if (profResult.status === 'fulfilled') setProfile(profResult.value);

      // Absences requires a term id; use the attendance selected term if available.
      const termId = attendance?.terms.find(t => t.id === attendance?.selectedTermId)?.id;
      if (termId) {
        try {
          const absResult = await myAmritaAbsences(sessionId, termId, new AbortController());
          setAbsences(absResult);
          setAbsencesTerm(termId);
        } catch {
          // Absences is optional; don't block the UI.
        }
      }
    } catch {
      // Data load failures are non-fatal; the connection is still established.
    }
  }, [sessionId, attendance]);

  const handleRefresh = useCallback(async () => {
    setBusy(true);
    try {
      await loadAllData();
    } finally {
      setBusy(false);
    }
  }, [loadAllData]);

  const handleDisconnect = useCallback(() => {
    if (authSessionIdRef.current) {
      // Fire-and-forget disconnect; ignore errors.
      myAmritaDisconnect(authSessionIdRef.current, new AbortController()).catch(() => {});
    }
    onDisconnect?.();
    reset();
  }, [reset, onDisconnect]);

  // Cleanup on unmount.
  useEffect(() => {
    return () => {
      stopPolling();
    };
  }, [stopPolling]);

  const lastUpdated = attendance?.updatedAt || profile?.updatedAt || absences?.updatedAt;

  const isConnected = phase === 'connected';
  const hasData = attendance?.subjects?.length || profile?.profile || absences?.absences?.length;

  return (
    <section className="space-y-4" aria-label="MyAmrita connection">
      <Card className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display font-bold text-ink">MyAmrita</h2>
            <p className="text-sm text-ink-faint">
              Student Portal attendance, profile and recorded absences — synced
              from your authenticated MyAmrita session. Not live; refresh to update.
            </p>
          </div>
          {isConnected ? (
            <Button
              type="button"
              onClick={handleDisconnect}
              disabled={busy}
              variant="ghost"
              size="sm"
            >
              Disconnect
            </Button>
          ) : (
            <Button
              type="button"
              onClick={handleConnect}
              disabled={busy || phase === 'connecting'}
              size="sm"
            >
              {busy ? 'Opening…' : 'Connect MyAmrita'}
            </Button>
          )}
        </div>

        {/* Progress status */}
        <div className="flex items-center gap-2">
          {phase === 'mfa-number' && mfaNumber && (
            <span className="text-xs font-mono font-bold text-ink bg-aurora/50 px-2 py-0.5 rounded">
              {mfaNumber}
            </span>
          )}
          <span className={`text-sm font-medium ${isConnected ? 'text-brand-600 dark:text-brand-400' : phase === 'error' || phase === 'expired' ? 'text-rose-600 dark:text-rose-400' : 'text-ink-soft'}`}>
            {PHASE_LABELS[phase]}
          </span>
        </div>

        {error && (
          <p className="text-sm text-rose-600 dark:text-rose-400" role="alert">
            {error}
          </p>
        )}

        {isConnected && hasData && (
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-ink/10">
            <span className="text-xs text-ink-faint">
              Last successful sync: {lastUpdated ? new Date(lastUpdated).toLocaleString() : '—'}
            </span>
            <Button
              type="button"
              onClick={handleRefresh}
              disabled={busy}
              size="sm"
              variant="ghost"
            >
              {busy ? 'Refreshing…' : 'Refresh'}
            </Button>
          </div>
        )}
      </Card>

      {/* Attendance data */}
      {isConnected && attendance && attendance.subjects.length > 0 && (
        <Card className="space-y-3">
          <h3 className="font-display font-semibold text-ink">Attendance</h3>
          <p className="text-sm text-ink-faint">
            {attendance.terms.find(t => t.id === attendance.selectedTermId)?.name || 'Selected term'}
            &bull; Saved report, not live
          </p>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {attendance.subjects.map(subject => (
              <Card key={subject.courseId} className="p-3 space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-mono text-xs font-semibold text-brand-500">{subject.courseCode}</p>
                    <h4 className="font-semibold text-ink">{subject.name}</h4>
                    <p className="break-words text-xs text-ink-faint">{subject.className}</p>
                  </div>
                  {subject.attendance !== null && (
                    <span className="text-sm font-semibold text-ink">{subject.attendance}%</span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1 text-xs text-ink-soft">
                  <Badge tone="neutral">Total: {subject.totalClasses ?? '—'}</Badge>
                  <Badge tone="neutral">Present: {subject.attendedClasses ?? '—'}</Badge>
                  <Badge tone="neutral">Absent: {subject.absent ?? '—'}</Badge>
                  <Badge tone="neutral">Duty: {subject.dutyLeave ?? '—'}</Badge>
                  <Badge tone="neutral">Medical: {subject.medicalLeave ?? '—'}</Badge>
                </div>
              </Card>
            ))}
          </div>
        </Card>
      )}

      {/* Profile data */}
      {isConnected && profile && (
        <Card className="space-y-3">
          <h3 className="font-display font-semibold text-ink">Academic Profile</h3>
          <p className="text-sm text-ink-faint">Saved report, not live</p>
          <dl className="grid gap-3 sm:grid-cols-2">
            {Object.entries({
              Name: profile.profile.name,
              'Roll number': profile.profile.rollNumber,
              Programme: profile.profile.programme,
              Specialization: profile.profile.specialization,
              Batch: profile.profile.batch,
              Campus: profile.profile.campus,
            }).filter(([, v]) => v).map(([label, value]) => (
              <div key={label} className="col-span-2 sm:col-span-1">
                <dt className="text-xs text-ink-faint">{label}</dt>
                <dd className="break-words text-ink">{value}</dd>
              </div>
            ))}
          </dl>
        </Card>
      )}

      {/* Absences data */}
      {isConnected && absences && absences.absences.length > 0 && (
        <Card className="space-y-3">
          <h3 className="font-display font-semibold text-ink">Recorded Absences</h3>
          <p className="text-sm text-ink-faint">
            {absencesTerm && absencesTerm.length > 0 ? `Term: ${absencesTerm}` : 'Selected term'}
            &bull; Only recorded absences are shown; missing dates do not imply presence
          </p>
          {absences.absences.map(section => (
            <div key={section.courseId} className="border border-ink/10 rounded-lg p-3">
              <h4 className="font-semibold text-ink">{section.courseId}</h4>
              <ul className="text-sm text-ink-soft space-y-1">
                {section.dates.map((d, i) => (
                  <li key={`${d.date}:${d.period}:${i}`}>{d.date} &bull; Period {d.period}</li>
                ))}
                {section.dates.length === 0 && <li>No recorded absences</li>}
              </ul>
            </div>
          ))}
        </Card>
      )}

      {!isConnected && phase !== 'disconnected' && phase !== 'error' && phase !== 'expired' && (
        <Card className="space-y-2">
          <p className="text-sm text-ink-soft">
            Complete Microsoft sign-in and Authenticator approval in the browser
            window that opened. Then return here — data loads automatically.
          </p>
        </Card>
      )}
    </section>
  );
}
