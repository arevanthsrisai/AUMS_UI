export function readAbsences(term: string, visibleOnly?: boolean): { success: true; selectedTermId: string; absences: { courseId: string; dates: { date: string; period: string }[] }[] } | null;
