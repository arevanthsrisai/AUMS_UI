import type { MyAmritaReport } from './myAmrita';
export const attendanceHeader: string;
export function readAttendanceTable(table: HTMLTableElement, options?: { flattened?: boolean }): MyAmritaReport['subjects'] | null;
export function readAttendanceDocument(doc: ParentNode, id?: string | null): ({ success: true } & MyAmritaReport) | { code: string };
