/**
 * MyAmrita API client.
 *
 * All endpoints require the AUMS sessionId (x-session-id header) for the
 * data-fetching endpoints. The auth endpoints (connect, auth-status,
 * complete) use a separate Playwright auth sessionId returned by connect.
 */

import { API_BASE, fetchWithTimeout } from './api';

export interface MyAmritaAuthStatus {
  phase: 'in_progress' | 'on_login_page' | 'waiting_mfa' | 'mfa_number_matching' | 'on_students_portal' | 'complete' | 'failed' | 'not_found' | 'timeout';
  mfaNumber?: string;
  error?: string;
  url?: string;
  title?: string;
}

export interface MyAmritaConnectResult {
  success: boolean;
  sessionId?: string;
  code?: string;
  error?: string;
}

export interface MyAmritaCompleteResult {
  success: boolean;
  sessionId?: string;
  error?: string;
}

export interface MyAmritaAttendanceSubject {
  courseId: string;
  className: string;
  courseCode: string;
  name: string;
  faculty: string[];
  totalClasses: number | null;
  attendedClasses: number | null;
  dutyLeave: number | null;
  absent: number | null;
  attendance: number | null;
  medicalLeave: number | null;
}

export interface MyAmritaAttendanceData {
  success: boolean;
  terms: { id: string; name: string }[];
  selectedTermId: string;
  subjects: MyAmritaAttendanceSubject[];
  updatedAt: string;
}

export interface MyAmritaProfileData {
  success: boolean;
  profile: {
    name?: string;
    rollNumber?: string;
    programme?: string;
    specialization?: string;
    batch?: string;
    campus?: string;
    school?: string;
    allotment?: string;
    applicationNumber?: string;
    phone?: string;
    email?: string;
  };
  updatedAt: string;
}

export interface MyAmritaAbsenceDate {
  date: string;
  period: string;
}

export interface MyAmritaAbsenceSection {
  courseId: string;
  dates: MyAmritaAbsenceDate[];
}

export interface MyAmritaAbsencesData {
  success: boolean;
  selectedTermId: string;
  absences: MyAmritaAbsenceSection[];
  updatedAt: string;
}

/**
 * Start a Myamrita authentication session. Launches a visible Playwright
 * browser on the MyAmrita login page.
 */
export async function myAmritaConnect(controller: AbortController): Promise<MyAmritaConnectResult> {
  const res = await fetchWithTimeout(`${API_BASE}/myamrita/connect`, {
    method: 'POST',
    signal: controller.signal,
  }, 30_000);
  return res.json();
}

/**
 * Poll MyAmrita authentication progress.
 */
export async function myAmritaAuthStatus(authSessionId: string, controller: AbortController): Promise<MyAmritaAuthStatus> {
  const res = await fetchWithTimeout(`${API_BASE}/myamrita/auth-status/${authSessionId}`, {
    method: 'GET',
    signal: controller.signal,
  }, 10_000);
  return res.json();
}

/**
 * Complete MyAmrita authentication: save storageState, close browser.
 */
export async function myAmritaComplete(authSessionId: string, controller: AbortController): Promise<MyAmritaCompleteResult> {
  const res = await fetchWithTimeout(`${API_BASE}/myamrita/complete/${authSessionId}`, {
    method: 'POST',
    signal: controller.signal,
  }, 30_000);
  return res.json();
}

/**
 * Disconnect MyAmrita and purge session.
 */
export async function myAmritaDisconnect(authSessionId: string, controller: AbortController): Promise<{ success: boolean }> {
  const res = await fetchWithTimeout(`${API_BASE}/myamrita/connect/${authSessionId}`, {
    method: 'DELETE',
    signal: controller.signal,
  }, 15_000);
  return res.json();
}

/**
 * Fetch MyAmrita attendance report.
 */
export async function myAmritaAttendance(sessionId: string, controller: AbortController): Promise<MyAmritaAttendanceData> {
  const res = await fetchWithTimeout(`${API_BASE}/myamrita/attendance`, {
    method: 'GET',
    headers: { 'x-session-id': sessionId },
    signal: controller.signal,
  }, 60_000);
  return res.json();
}

/**
 * Fetch MyAmrita academic profile.
 */
export async function myAmritaProfile(sessionId: string, controller: AbortController): Promise<MyAmritaProfileData> {
  const res = await fetchWithTimeout(`${API_BASE}/myamrita/profile`, {
    method: 'GET',
    headers: { 'x-session-id': sessionId },
    signal: controller.signal,
  }, 60_000);
  return res.json();
}

/**
 * Fetch MyAmrita recorded absences for a term.
 */
export async function myAmritaAbsences(sessionId: string, termId: string, controller: AbortController): Promise<MyAmritaAbsencesData> {
  const res = await fetchWithTimeout(`${API_BASE}/myamrita/absences?termId=${encodeURIComponent(termId)}`, {
    method: 'GET',
    headers: { 'x-session-id': sessionId },
    signal: controller.signal,
  }, 60_000);
  return res.json();
}
