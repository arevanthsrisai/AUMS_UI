import type { CourseEvent } from '../hooks/useAttendanceData';
import type { MyAmritaAbsence, MyAmritaReport } from './myAmrita';

export function absenceCalendar(entries: MyAmritaAbsence[], subjects: MyAmritaReport['subjects']) {
  const subjectsById = new Map(subjects.map(subject => [subject.courseId, subject]));
  const events: Record<string, CourseEvent[]> = {};
  for (const { courseId, dates } of entries) {
    const subject = subjectsById.get(courseId);
    for (const { date, period } of dates) {
      const [first, last] = period.split(/\s*[-–]\s*/).map(Number);
      if (!Number.isSafeInteger(first) || first < 1 || (last !== undefined && (!Number.isSafeInteger(last) || last < first))) continue;
      (events[date] ??= []).push({ date, period: first, periodTo: last, status: 'Absent', courseId,
        subjectCode: subject?.courseCode, subjectName: subject?.name ?? courseId });
    }
  }
  return { events, initialMonth: Object.keys(events).sort().pop()?.slice(0, 7) };
}