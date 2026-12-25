import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, X, Clock } from 'lucide-react';
import { Skeleton } from './ui/Skeleton';
import type { CourseEvent } from '../hooks/useAttendanceData';
import { formatDateLong, monthLabel, localIsoDate } from '../lib/utils';

const STATUS_DOT: Record<string, string> = {
  Present: 'bg-emerald-500',
  Absent: 'bg-rose-500',
  OD: 'bg-emerald-500',
  ML: 'bg-violet-500',
  Holiday: 'bg-slate-300',
  Cancelled: 'bg-slate-400',
};

// OD counts as Present for display purposes (attended with official duty).
function displayStatus(status: string): string {
  return status === 'OD' ? 'Present' : status;
}

function subjectLabel(e: CourseEvent): string {
  return e.subjectName || e.subjectCode || '';
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function AttendanceCalendar({ visibleEvents, loadingEvents = false, absencesOnly = false, initialMonth }: {
  visibleEvents: Record<string, CourseEvent[]>;
  loadingEvents?: boolean;
  absencesOnly?: boolean;
  initialMonth?: string;
}) {
  const [viewDate, setViewDate] = useState(() => initialMonth ? new Date(`${initialMonth}-01T12:00:00`) : new Date());
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const monthCells = useMemo(() => {
    const first = new Date(viewDate.getFullYear(), viewDate.getMonth(), 1).getDay();
    const days = new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 0).getDate();
    const cells: (number | null)[] = [];
    for (let i = 0; i < first; i++) cells.push(null);
    for (let d = 1; d <= days; d++) cells.push(d);
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [viewDate]);

  const monthPrefix = `${viewDate.getFullYear()}-${String(viewDate.getMonth() + 1).padStart(2, '0')}-`;

  // Events for the selected day, sorted chronologically by period.
  const selectedEvents = useMemo(() => {
    if (!selectedDate) return [];
    return (visibleEvents[selectedDate] || []).slice().sort((a, b) => a.period - b.period);
  }, [visibleEvents, selectedDate]);

  const navigate = (delta: number) => {
    setViewDate(prev => new Date(prev.getFullYear(), prev.getMonth() + delta, 1));
  };

  return <>
  {/* Month header */}
  <div className="mb-4 flex items-center justify-between">
    <h3 className="font-display text-lg font-bold text-ink">{monthLabel(viewDate)}</h3>
    <div className="flex gap-2">
      <button onClick={() => navigate(-1)} className="btn-secondary p-2" aria-label="Previous"><ChevronLeft className="h-4 w-4" /></button>
      <button onClick={() => setViewDate(new Date())} className="btn-secondary text-xs">Today</button>
      <button onClick={() => navigate(1)} className="btn-secondary p-2" aria-label="Next"><ChevronRight className="h-4 w-4" /></button>
    </div>
  </div>

  {/* Legend + Today jump */}
  <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
    <div className="flex flex-wrap gap-3 text-[11px] text-ink-soft">
      {!absencesOnly && <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-emerald-500" /> Present/OD</span>}
      <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-rose-500" /> {absencesOnly ? 'Recorded absence' : 'Absent'}</span>
      {/* ML + Holiday legend entries hidden temporarily (HIDDEN_EVENT_STATUSES) */}
    </div>
    <button
      onClick={() => { setViewDate(new Date()); setSelectedDate(localIsoDate()); }}
      className="rounded-lg border border-border px-3 py-2 text-xs font-semibold text-ink-soft transition hover:border-brand-300 hover:text-ink"
    >
      Jump to today
    </button>
  </div>

  {loadingEvents ? (
    <Skeleton className="h-72" />
  ) : (
    <>
      <div className="grid grid-cols-7 border-b border-border bg-surface/60">
        {WEEKDAYS.map(d => <div key={d} className="py-2 text-center text-xs font-semibold text-ink-faint">{d}</div>)}
      </div>
      <div className="grid grid-cols-7">
        {monthCells.map((day, i) => {
          if (day === null) return <div key={`e${i}`} className="min-h-12 border-b border-r border-border/60 sm:min-h-24" />;
          const iso = `${monthPrefix}${String(day).padStart(2, '0')}`;
          const evs = visibleEvents[iso] || [];
          const isToday = new Date().toDateString() === new Date(viewDate.getFullYear(), viewDate.getMonth(), day).toDateString();
          const isSelected = selectedDate === iso;
          const dayLabel = formatDateLong(iso);
          return (
            <motion.button
              key={iso}
              type="button"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: day * 0.004 }}
              onClick={() => setSelectedDate(isSelected ? null : iso)}
              aria-label={evs.length ? `${dayLabel}: ${evs.length} ${absencesOnly ? (evs.length === 1 ? 'recorded absence' : 'recorded absences') : (evs.length === 1 ? 'class' : 'classes')}` : dayLabel}
              aria-pressed={isSelected}
              className={`min-h-12 min-w-0 border-b border-r border-border/60 p-1 sm:min-h-[100px] sm:p-1.5 text-left transition touch-manipulation ${isSelected ? 'bg-brand-500/10 ring-2 ring-inset ring-brand-400' : 'hover:bg-ink/5 dark:hover:bg-white/5'}`}
            >
              <span className={`text-xs font-semibold ${isToday ? 'text-brand-500' : 'text-ink-soft'}`}>{day}</span>
              {evs.length > 0 && (
                <span className="ml-auto flex items-center gap-1 text-[9px] font-bold">
                  {(() => {
                    const p = evs.filter(e => e.status === 'Present' || e.status === 'OD').length;
                    const a = evs.filter(e => e.status === 'Absent').length;
                    return (
                      <>
                        {p > 0 && <span className="text-emerald-600 dark:text-emerald-400">{p}P</span>}
                        {a > 0 && <span className="text-rose-600 dark:text-rose-400">{a}A</span>}
                      </>
                    );
                  })()}
                </span>
              )}
              <div className="mt-1 hidden space-y-0.5 sm:block">
                {evs.slice(0, 3).map((e, idx) => (
                  <div key={idx} className="flex items-center gap-1 rounded bg-ink/5 px-1 py-0.5 dark:bg-white/5">
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${STATUS_DOT[displayStatus(e.status)] || 'bg-slate-400'}`} />
                    <span className="truncate text-[10px] text-ink-soft" title={e.subjectCode ? `${e.subjectCode}` : undefined}>{subjectLabel(e)}</span>
                  </div>
                ))}
                {evs.length > 3 && <p className="px-1 text-[10px] text-ink-faint">+{evs.length - 3} more</p>}
              </div>
            </motion.button>
          );
        })}
      </div>
    </>
  )}

  {/* Selected day details */}
  <AnimatePresence>
    {selectedDate && (
      <motion.section
        key={selectedDate}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 8 }}
        transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
        aria-label={`${absencesOnly ? 'Absences' : 'Classes'} on ${formatDateLong(selectedDate)}`}
      >
        <div className="mt-4 rounded-2xl border border-border bg-surface/50">
          <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
            <div>
              <p className="font-display text-base font-bold text-ink">{formatDateLong(selectedDate)}</p>
              <p className="text-xs text-ink-faint">
                {absencesOnly ? `${selectedEvents.length} recorded ${selectedEvents.length === 1 ? 'absence' : 'absences'}` : selectedEvents.length ? `${selectedEvents.length} class${selectedEvents.length === 1 ? '' : 'es'}` : 'No classes scheduled'}
              </p>
            </div>
            <button
              onClick={() => setSelectedDate(null)}
              className="rounded-lg p-2 text-ink-faint transition hover:bg-ink/5 hover:text-ink dark:hover:bg-white/10"
              aria-label="Close day details"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {selectedEvents.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-ink-faint">{absencesOnly ? 'No absences recorded on this day.' : 'No classes on this day.'}</p>
          ) : (
            <ul className="divide-y divide-border/60">
              {selectedEvents.map((e, i) => {
                const periodRange = e.periodTo && e.periodTo !== e.period ? `${e.period}–${e.periodTo}` : String(e.period);
                const hours = e.hours || (e.periodTo && e.periodTo !== e.period ? e.periodTo - e.period + 1 : 1);
                return (
                  <li key={i} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate font-semibold text-ink">{subjectLabel(e)}</p>
                        <span className="font-mono text-[11px] text-ink-faint">{e.subjectCode}</span>
                      </div>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-soft">
                        <span className="flex items-center gap-1">
                          <Clock className="h-3 w-3" /> Period {periodRange}
                        </span>
                        {!absencesOnly && <span>{hours} {hours === 1 ? 'hour' : 'hours'}</span>}
                      </p>
                    </div>
                    <span className={`chip shrink-0 font-semibold ${displayStatus(e.status) === 'Present' ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : displayStatus(e.status) === 'Absent' ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400' : 'bg-ink/5 text-ink-soft'}`}>
                      {displayStatus(e.status)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </motion.section>
    )}
  </AnimatePresence>
  </>;
}
