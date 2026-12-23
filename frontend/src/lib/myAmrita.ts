export const OFFICIAL_LOGIN = 'https://my.amrita.edu/index/login';
export const OFFICIAL_ATTENDANCE = 'https://students.amrita.edu/client/class-attendance';

export interface MyAmritaReport {
  terms: { id: string; name: string }[];
  selectedTermId: string;
  updatedAt: string | null;
  subjects: {
    courseId: string; className: string; courseCode: string; name: string; faculty: string[];
    totalClasses: number | null; attendedClasses: number | null; dutyLeave: number | null;
    absent: number | null; attendance: number | null; medicalLeave: number | null;
  }[];
}