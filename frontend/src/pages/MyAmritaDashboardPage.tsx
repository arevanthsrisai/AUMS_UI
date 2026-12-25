import { useRef, useState } from 'react';
import {
  AlertTriangle, BookOpen, CalendarX2, CheckCircle2, RefreshCw, UserRound,
} from 'lucide-react';
import { Card } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { ProgressRing } from '../components/ui/ProgressRing';
import { MyAmritaConnect } from '../components/MyAmritaConnect';
import type { MyAmritaConnectionData } from '../lib/myAmritaApi';

interface MyAmritaDashboardPageProps {
  data: MyAmritaConnectionData;
  busy: boolean;
  error: string | null;
  onRefresh: (term?: string) => void;
  onSelectTerm: (term: string) => void;
  onReconnectComplete: (data: MyAmritaConnectionData, token: string, remember?: boolean) => void;
}

function formatUpdated(value: string | null | undefined): string {
  if (!value) return 'Not yet refreshed';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Not yet refreshed';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function termName(data: MyAmritaConnectionData): string | null {
  return data.terms.find((term) => term.id === data.selectedTermId)?.name ?? null;
}

export function MyAmritaDashboardPage({
  data,
  busy,
  error,
  onRefresh,
  onSelectTerm,
  onReconnectComplete,
}: MyAmritaDashboardPageProps) {
  const [reconnecting, setReconnecting] = useState(false);
  const reconnectRef = useRef<HTMLDivElement>(null);

  const profile = data.profile;
  const profileFields: [string, string | undefined][] = [
    ['Name', profile?.name],
    ['Roll number', profile?.rollNumber],
    ['Programme', profile?.programme],
    ['Specialization', profile?.specialization],
    ['Batch', profile?.batch],
    ['Campus', profile?.campus],
    ['School', profile?.school],
  ];
  const visibleProfileFields = profileFields.filter((entry): entry is [string, string] => !!entry[1]);

  const currentTerm = termName(data);
  const subjects = data.attendance?.subjects ?? null;
  const absenceSections = data.absences?.absences ?? null;
  const reportErrorMessages = error ? [error] : [];

  const openReconnect = () => {
    setReconnecting(true);
    window.setTimeout(() => {
      reconnectRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      reconnectRef.current?.focus();
    }, 60);
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Overview */}
      <Card className="space-y-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-2xl font-bold text-ink">
                {profile?.name ? `Welcome, ${profile.name.split(' ')[0]}` : 'MyAmrita dashboard'}
              </h2>
              <Badge tone={data.needsReconnect ? 'warning' : 'success'}>
                {data.needsReconnect ? 'Reconnection required' : 'Connected'}
              </Badge>
            </div>
            {(profile?.rollNumber || profile?.programme || profile?.campus) && (
              <p className="mt-1 break-words text-sm text-ink-soft">
                {[profile?.rollNumber, profile?.programme, profile?.campus].filter(Boolean).join(' · ')}
              </p>
            )}
            <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-faint">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
              Last successful refresh: {formatUpdated(data.lastSuccessfulRefresh)}
            </p>
            {currentTerm && <p className="mt-1 text-xs text-ink-faint">Viewing {currentTerm}</p>}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="flex flex-col gap-1">
              <label htmlFor="myamrita-term" className="text-xs font-medium text-ink-faint">Academic term</label>
              <select
                id="myamrita-term"
                className="input min-h-[44px] w-full sm:w-60"
                value={data.selectedTermId ?? ''}
                onChange={(event) => {
                  const next = event.target.value;
                  if (next && next !== data.selectedTermId) onSelectTerm(next);
                }}
                disabled={busy || data.needsReconnect || data.terms.length === 0}
              >
                {data.terms.length === 0 && <option value="">No terms available</option>}
                {data.terms.map((term) => (
                  <option key={term.id} value={term.id}>{term.name}</option>
                ))}
              </select>
            </div>
            <Button
              type="button"
              variant="secondary"
              className="min-h-[44px] sm:mb-0"
              onClick={() => onRefresh(data.selectedTermId ?? undefined)}
              disabled={busy || data.needsReconnect}
              loading={busy}
            >
              {!busy && <RefreshCw className="h-4 w-4" aria-hidden />}
              {busy ? 'Refreshing…' : 'Refresh'}
            </Button>
          </div>
        </div>

        {data.cached && !data.needsReconnect && !busy && (
          <p className="text-xs text-ink-faint">
            Showing saved reports from your last refresh. Use Refresh to check for newer information.
          </p>
        )}
        {busy && (
          <p className="text-xs text-ink-soft" role="status" aria-live="polite">
            Updating your attendance, profile and recorded absences…
          </p>
        )}
      </Card>

      {/* Refresh errors */}
      {reportErrorMessages.length > 0 && !data.needsReconnect && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-300/50 bg-rose-500/10 p-4 text-sm text-rose-600 dark:text-rose-400" role="alert">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <div className="space-y-1">
            {reportErrorMessages.map((message) => <p key={message}>{message}</p>)}
            <p className="text-xs opacity-90">Your last saved reports are still available.</p>
          </div>
        </div>
      )}

      {/* Reconnection */}
      {data.needsReconnect && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-300/60 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-200 sm:flex-row sm:items-center sm:justify-between" role="status" aria-live="polite">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <div>
              <p className="font-semibold">Reconnect to refresh MyAmrita</p>
              <p className="text-xs opacity-90">Your university session expired. Your saved reports are still available below.</p>
            </div>
          </div>
          {!reconnecting && (
            <Button type="button" className="min-h-[44px] shrink-0" onClick={openReconnect}>
              Reconnect
            </Button>
          )}
        </div>
      )}

      {reconnecting && (
        <div
          ref={reconnectRef}
          tabIndex={-1}
          className="scroll-mt-24 rounded-xl border border-border bg-surface-overlay p-5 shadow-pop focus:outline-none"
        >
          <h3 className="font-display text-lg font-bold text-ink">Reconnect MyAmrita</h3>
          <p className="mb-4 mt-1 text-sm text-ink-faint">Sign in again to refresh your saved reports.</p>
          <MyAmritaConnect
            embedded
            mode="reconnect"
            initialRemember={data.remember !== false}
            onComplete={(nextData, token, remember) => {
              setReconnecting(false);
              onReconnectComplete(nextData, token, remember);
            }}
            onCancel={() => setReconnecting(false)}
          />
        </div>
      )}

      {/* Academic profile */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-brand-500/10 text-brand-500">
              <UserRound className="h-5 w-5" aria-hidden />
            </span>
            <div>
              <h3 className="font-display text-lg font-bold text-ink">Academic profile</h3>
              <p className="text-xs text-ink-faint">Updated {formatUpdated(data.updatedAt.profile)}</p>
            </div>
          </div>
        </div>
        {visibleProfileFields.length > 0 ? (
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {visibleProfileFields.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-xs font-medium text-ink-faint">{label}</dt>
                <dd className="mt-0.5 break-words text-sm font-medium text-ink">{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-sm text-ink-faint">
            {data.needsReconnect
              ? 'Reconnect to load your academic profile.'
              : 'Your academic profile is not available yet. Refresh to try again.'}
          </p>
        )}
      </Card>

      {/* Attendance */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <BookOpen className="h-5 w-5" aria-hidden />
            </span>
            <div>
              <h3 className="font-display text-lg font-bold text-ink">Attendance</h3>
              <p className="text-xs text-ink-faint">
                {currentTerm ? `${currentTerm} · ` : ''}Updated {formatUpdated(data.updatedAt.attendance)}
              </p>
            </div>
          </div>
          {subjects && subjects.length > 0 && (
            <Badge tone="neutral">{subjects.length} course section{subjects.length === 1 ? '' : 's'}</Badge>
          )}
        </div>

        {subjects === null ? (
          <p className="text-sm text-ink-faint">
            {data.needsReconnect
              ? 'Reconnect to load attendance for this term.'
              : 'Attendance for this term has not been loaded. Refresh to try again.'}
          </p>
        ) : subjects.length === 0 ? (
          <p className="text-sm text-ink-faint">No attendance records for this term.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {subjects.map((subject) => (
              <div key={subject.courseId} className="rounded-xl border border-border bg-surface-raised p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-mono text-sm font-semibold text-brand-500">{subject.courseCode}</p>
                    <h4 className="break-words font-semibold text-ink">{subject.name}</h4>
                    <p className="break-words text-xs text-ink-faint">{subject.className}</p>
                  </div>
                  {subject.totalClasses !== 0 && subject.attendance !== null && (
                    <ProgressRing value={subject.attendance} size={56} stroke={5} label={subject.courseCode} />
                  )}
                </div>
                {subject.faculty.length > 0 && (
                  <p className="mt-2 break-words text-sm text-ink-soft">{subject.faculty.join(' · ')}</p>
                )}
                {subject.totalClasses === 0 ? (
                  <p className="mt-3 text-sm text-ink-soft">No classes conducted yet.</p>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {subject.attendance === null && <Badge tone="neutral">Percentage unavailable</Badge>}
                    <Badge tone="neutral">Total: {subject.totalClasses ?? '—'}</Badge>
                    <Badge tone="neutral">Present: {subject.attendedClasses ?? '—'}</Badge>
                    <Badge tone="neutral">Absent: {subject.absent ?? '—'}</Badge>
                    <Badge tone="neutral">Duty leave: {subject.dutyLeave ?? '—'}</Badge>
                    <Badge tone="neutral">Medical leave: {subject.medicalLeave ?? '—'}</Badge>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Recorded absences */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <CalendarX2 className="h-5 w-5" aria-hidden />
            </span>
            <div>
              <h3 className="font-display text-lg font-bold text-ink">Recorded absences</h3>
              <p className="text-xs text-ink-faint">
                {currentTerm ? `${currentTerm} · ` : ''}Updated {formatUpdated(data.updatedAt.absences)}
              </p>
            </div>
          </div>
        </div>

        {absenceSections === null ? (
          <p className="text-sm text-ink-faint">
            {data.needsReconnect
              ? 'Reconnect to load recorded absences for this term.'
              : 'Recorded absences for this term have not been loaded. Refresh to try again.'}
          </p>
        ) : absenceSections.length === 0 ? (
          <p className="text-sm text-ink-faint">No recorded absences for this term.</p>
        ) : (
          <div className="space-y-3">
            {absenceSections.map((section) => {
              const match = data.attendance?.subjects.find((subject) => subject.courseId === section.courseId);
              return (
                <div key={section.courseId} className="rounded-xl border border-border p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="break-words font-semibold text-ink">
                        {match ? `${match.courseCode} · ${match.name}` : section.courseId}
                      </p>
                      {match && <p className="break-words text-xs text-ink-faint">{section.courseId}</p>}
                    </div>
                    <Badge tone={section.dates.length > 0 ? 'warning' : 'neutral'}>
                      {section.dates.length > 0 ? `${section.dates.length} recorded` : 'None recorded'}
                    </Badge>
                  </div>
                  {section.dates.length > 0 ? (
                    <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                      {section.dates.map((entry, index) => (
                        <li
                          key={`${section.courseId}-${entry.date}-${entry.period}-${index}`}
                          className="flex items-center justify-between gap-2 rounded-lg bg-ink/[0.04] px-3 py-2 text-sm dark:bg-white/[0.04]"
                        >
                          <span className="font-mono text-xs text-ink-soft">{entry.date}</span>
                          <span className="text-ink">Period {entry.period}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-sm text-ink-faint">No absence dates recorded for this course in this term.</p>
                  )}
                </div>
              );
            })}
            <p className="text-xs text-ink-faint">Only absences recorded by the Student Portal are shown.</p>
          </div>
        )}
      </Card>
    </div>
  );
}
