import type { MyAmritaReport } from './myAmrita';
export function readAttendanceDocument(doc: ParentNode, id?: string | null): ({ success: true } & MyAmritaReport) | { code: string };
