export const PORTAL = 'https://students.amrita.edu';
export const ATTENDANCE_PATH = '/client/class-attendance';
export const validTerm = (term) => typeof term === 'string' && /^\d{1,16}$/.test(term);