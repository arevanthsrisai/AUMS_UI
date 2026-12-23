import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { AttendanceCalendar } from '../components/AttendanceCalendar';
import { Card } from '../components/ui/Card';
import { CardSkeleton, Skeleton } from '../components/ui/Skeleton';
import { EmptyState } from '../components/ui/EmptyState';
import { useAttendanceData, fetchCourseAttendance, hydrateCalendarCache, type CourseEvent, type CourseAttendanceResponse } from '../hooks/useAttendanceData';

interface CalendarPageProps {
  sessionId: string;
  preferredSemester?: number;
}

// TEMPORARY (product decision): ML and Holiday events are hidden from the
// calendar everywhere — month grid, week view, agenda, and day detail. Set
// this to an empty array to re-enable them; no other change is needed.
const HIDDEN_EVENT_STATUSES = ['ML', 'Holiday'];
const isHiddenStatus = (status: string) => HIDDEN_EVENT_STATUSES.includes(status);


export function CalendarPage({ sessionId, preferredSemester }: CalendarPageProps) {
  const { semesters, selectedSemester, setSelectedSemester, attendance, loadingSemesters, loadingAttendance, error, loadAttendance } = useAttendanceData(sessionId, preferredSemester);
  const [allEvents, setAllEvents] = useState<Record<string, CourseEvent[]>>({});
  const [loadingEvents, setLoadingEvents] = useState(false);
  // True when every course fetch of the latest run failed with nothing to show.
  const [eventsError, setEventsError] = useState(false);
  // Monotonic run id: only the latest load may write events / clear the flag.
  // Previously a stale slow run could finish after a newer one and clobber
  // both the grid and loadingEvents (the "stuck loading" bug).
  const loadSeqRef = useRef(0);

  // Turn cached per-course responses into the day-keyed event map, tagging
  // events with the subject info from the freshly loaded attendance list.
  function cachedEventsToMap(
    cached: Array<CourseAttendanceResponse & { courseId: string }>,
    subjects: { courseId?: string; courseCode: string; name: string }[]
  ): Record<string, CourseEvent[]> {
    const byId = new Map(subjects.map((s) => [s.courseId, s] as const));
    const map: Record<string, CourseEvent[]> = {};
    for (const c of cached) {
      const subject = byId.get(c.courseId);
      if (!subject) continue;
      c.events?.forEach((e: CourseEvent) => {
        (map[e.date] ||= []).push({
          date: e.date,
          period: e.period,
          periodTo: e.periodTo,
          hours: e.hours,
          status: e.status,
          subjectCode: subject.courseCode,
          subjectName: subject.name,
          courseId: e.courseId ?? c.courseId,
        });
      });
    }
    return map;
  }

  const loadAllEvents = async () => {
    const subjects = attendance?.subjects || [];
    const semId = selectedSemester;
    if (!subjects.length || !semId) return;
    const runId = ++loadSeqRef.current;
    setEventsError(false);
    try {
      // Stale-while-revalidate: hydrate the grid instantly from the
      // localStorage cache, then fetch fresh data and reconcile.
      const subjectIds = subjects.map((s) => s.courseId).filter((v): v is string => !!v);
      const cached = hydrateCalendarCache(sessionId, semId, subjectIds);
      if (cached) {
        // Instant interactive grid from cache; fresh data reconciles below.
        setAllEvents(cachedEventsToMap(cached, subjects));
      }
      // Only block the grid when there is nothing cached to show — a
      // background refresh must never replace a rendered calendar with a
      // skeleton (that was the "loading loop" the user had to poke away).
      if (!cached) setLoadingEvents(true);

      // Fetch all courses concurrently (bounded) instead of sequentially:
      // N slow AUMS round-trips used to serialize into a multi-second blank.
      const courseIds = subjects
        .map((s) => ({ subject: s, courseId: s.courseId }))
        .filter((x): x is { subject: (typeof subjects)[number]; courseId: string } => !!x.courseId);
      const CONCURRENCY = 4;
      const results: Array<{ subject: (typeof subjects)[number]; res: CourseAttendanceResponse; courseId: string } | null> =
        new Array(courseIds.length).fill(null);
      let next = 0;
      const workers = Array.from({ length: Math.min(CONCURRENCY, courseIds.length) }, async () => {
        while (next < courseIds.length) {
          const idx = next++;
          const { subject, courseId } = courseIds[idx];
          const res = await fetchCourseAttendance(sessionId, semId, courseId);
          results[idx] = { subject, res, courseId };
        }
      });
      await Promise.all(workers);
      // A newer run superseded this one — drop our results entirely.
      if (runId !== loadSeqRef.current) return;

      const map: Record<string, CourseEvent[]> = {};
      let fetched = 0;
      for (const item of results) {
        if (!item) continue;
        const { subject, res, courseId } = item;
        if (res.success && res.events) {
          fetched += 1;
          res.events.forEach((e) => {
            (map[e.date] ||= []).push({
              date: e.date,
              period: e.period,
              periodTo: e.periodTo,
              hours: e.hours,
              status: e.status,
              subjectCode: subject.courseCode,
              subjectName: subject.name,
              courseId: e.courseId ?? courseId,
            });
          });
        }
      }
      // Adopt the fresh snapshot only if at least one course fetch succeeded;
      // a transient AUMS failure must not blank a grid the cache just drew.
      if (fetched > 0) setAllEvents(map);
      else if (!cached && subjects.length > 0) setEventsError(true);
    } catch {
      if (runId === loadSeqRef.current && !Object.keys(allEvents).length) setEventsError(true);
    } finally {
      // Only the latest run may clear the flag; a stale run clearing it
      // early (or never) is what left the skeleton stuck on screen.
      if (runId === loadSeqRef.current) setLoadingEvents(false);
    }
  };

  // Switching semesters must not leave the previous semester's events on
  // the grid (or a selected day that belongs to it) while the new one loads.
  // Bump the run id first so any in-flight load for the OLD semester is
  // invalidated and can't write its results after this reset.
  useEffect(() => {
    loadSeqRef.current += 1;
    setAllEvents({});
    setEventsError(false);
    setLoadingEvents(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSemester]);

  // Auto-load attendance once the semester resolves. Previously this ran once
  // on mount when selectedSemester was still '' (no-op) and never re-ran —
  // the calendar stayed empty until the user clicked "Load Attendance".
  // Deduped per session+semester so StrictMode double-effects and profile
  // late-resolution don't fire duplicate report requests.
  const autoLoadRef = useRef('');
  useEffect(() => {
    if (!selectedSemester) return;
    const key = `${sessionId}:${selectedSemester}`;
    if (autoLoadRef.current === key) return;
    autoLoadRef.current = key;
    loadAttendance(selectedSemester);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, selectedSemester]);

  // Load the grid whenever the semester's attendance is ready. Deduped so a
  // background refresh (new attendance object, same subject set) doesn't
  // restart the whole fetch fan-out, and guarded so another semester's
  // attendance never renders under the current selection.
  const eventsKeyRef = useRef('');
  useEffect(() => {
    if (!attendance?.subjects?.length || !selectedSemester) return;
    if (attendance.semesterId && attendance.semesterId !== selectedSemester) return;
    const key = `${selectedSemester}:${attendance.subjects.map((s) => s.courseId || s.courseCode).join(',')}`;
    if (eventsKeyRef.current === key) return;
    eventsKeyRef.current = key;
    loadAllEvents();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attendance, selectedSemester]);

  // Single choke point for the temporary ML/Holiday hide: every consumer
  // below (grid counts, chips, agenda, day detail) reads visibleEvents.
  const visibleEvents = useMemo(() => {
    if (!HIDDEN_EVENT_STATUSES.length) return allEvents;
    const filtered: Record<string, CourseEvent[]> = {};
    for (const [date, events] of Object.entries(allEvents)) {
      const kept = events.filter((e) => !isHiddenStatus(e.status));
      if (kept.length) filtered[date] = kept;
    }
    return filtered;
  }, [allEvents]);

  if (loadingSemesters || (loadingAttendance && !attendance)) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-24" />
        <CardSkeleton count={2} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Card className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 font-display text-xl font-bold text-ink">
            <CalendarDays className="h-6 w-6 text-brand-500" /> Attendance Calendar
          </h2>
          <p className="text-sm text-ink-faint">All subjects, one timeline</p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
          <select value={selectedSemester} onChange={(e) => setSelectedSemester(e.target.value)} className="input w-full sm:w-36 py-2 text-sm" aria-label="Select semester">
            {semesters.map(s => <option key={s.id} value={s.id}>Sem {s.name}</option>)}
          </select>
        </div>
      </Card>

      {error && (
        <Card className="border-rose-300/50 bg-rose-500/5">
          <p className="font-medium text-rose-600 dark:text-rose-400">{error}</p>
          <button onClick={() => { autoLoadRef.current = ''; loadAttendance(selectedSemester); }} className="btn-secondary mt-3 text-xs">Retry</button>
        </Card>
      )}

      {!attendance?.subjects?.length && !loadingAttendance ? (
        <EmptyState icon={CalendarDays} title="No attendance data" description="Load attendance first to populate the calendar." actionLabel="Load Attendance" onAction={() => loadAttendance()} />
      ) : (
        <Card>
          {eventsError && (
            <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-rose-300/40 bg-rose-500/5 px-4 py-3">
              <p className="text-sm text-rose-600 dark:text-rose-400">Couldn\u2019t load course events from AUMS.</p>
              <button onClick={() => { eventsKeyRef.current = ''; loadAllEvents(); }} className="btn-secondary text-xs">Retry</button>
            </div>
          )}
          <AttendanceCalendar key={selectedSemester} visibleEvents={visibleEvents} loadingEvents={loadingEvents} />
        </Card>
      )}
    </div>
  );
}
