/**
 * MyAmrita connection API client.
 *
 * The application token is an opaque identifier stored in localStorage.
 * University session cookies never reach the browser application.
 */

import { API_BASE, fetchWithTimeout } from './api';

export interface AcademicTerm {
  id: string;
  name: string;
}

export interface MyAmritaSubject {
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

export interface MyAmritaProfile {
  name?: string;
  rollNumber?: string;
  programme?: string;
  specialization?: string;
  batch?: string;
  campus?: string;
  school?: string;
}

export interface MyAmritaAbsenceDate {
  date: string;
  period: string;
}

export interface MyAmritaAbsenceSection {
  courseId: string;
  dates: MyAmritaAbsenceDate[];
}

export type MyAmritaReportKey = 'attendance' | 'profile' | 'absences';

export interface MyAmritaConnectionData {
  success: true;
  connected: true;
  remember: boolean;
  needsReconnect: boolean;
  terms: AcademicTerm[];
  selectedTermId: string | null;
  profile: MyAmritaProfile | null;
  attendance: { subjects: MyAmritaSubject[] } | null;
  absences: { absences: MyAmritaAbsenceSection[] } | null;
  updatedAt: {
    attendance: string | null;
    profile: string | null;
    absences: string | null;
  };
  lastSuccessfulRefresh: string | null;
  cached: boolean;
  reportErrors: Partial<Record<MyAmritaReportKey | 'session', string>>;
}

export type MyAmritaAuthPhase =
  | 'waiting-browser'
  | 'connecting'
  | 'retrieving'
  | 'complete'
  | 'failed'
  | 'timeout'
  | 'cancelled';

export interface MyAmritaAuthStatus {
  success?: boolean;
  phase: MyAmritaAuthPhase;
  sessionId?: string;
  data?: MyAmritaConnectionData;
  code?: string;
  error?: string;
}

export interface MyAmritaConnectResponse {
  success: boolean;
  authId?: string;
  phase?: MyAmritaAuthPhase;
  portalUrl?: string;
  expiresInSeconds?: number;
  code?: string;
  error?: string;
}

export interface MyAmritaApiResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  code?: string;
  error?: string;
}

const TOKEN_KEY = 'aums-ui:myamrita-session:1';
const PROVIDER_KEY = 'aums-ui:active-provider:1';
const TOKEN_PATTERN = /^[a-f0-9]{64}$/;

export function loadMyAmritaToken(): string | null {
  try {
    const value = localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY);
    return value && TOKEN_PATTERN.test(value) ? value : null;
  } catch {
    return null;
  }
}

/** Persist the opaque token across visits only when the student asked to stay signed in. */
export function saveMyAmritaToken(token: string, persist = true): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
    (persist ? localStorage : sessionStorage).setItem(TOKEN_KEY, token);
  } catch { /* storage unavailable */ }
}

export function clearMyAmritaToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
  } catch { /* storage unavailable */ }
}

export type ProviderId = 'aums' | 'myamrita';

export function loadActiveProvider(): ProviderId | null {
  try {
    const value = localStorage.getItem(PROVIDER_KEY);
    return value === 'aums' || value === 'myamrita' ? value : null;
  } catch {
    return null;
  }
}

export function saveActiveProvider(provider: ProviderId | null): void {
  try {
    if (provider) localStorage.setItem(PROVIDER_KEY, provider);
    else localStorage.removeItem(PROVIDER_KEY);
  } catch { /* storage unavailable */ }
}

function authHeaders(token: string): Record<string, string> {
  return { 'x-myamrita-session-id': token };
}

async function readBody(response: Response): Promise<any> {
  try { return await response.json(); } catch { return null; }
}

export async function startMyAmritaConnect(remember: boolean): Promise<{ ok: boolean; status: number; body: MyAmritaConnectResponse }> {
  const response = await fetchWithTimeout(`${API_BASE}/myamrita/connect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ remember }),
  }, 15_000);
  const body = await readBody(response);
  return {
    ok: response.ok && !!body?.success,
    status: response.status,
    body: body ?? { success: false, error: 'Unable to start MyAmrita sign-in.' },
  };
}

export async function getMyAmritaAuthStatus(authId: string): Promise<{ ok: boolean; status: number; body: MyAmritaAuthStatus | null }> {
  const response = await fetchWithTimeout(`${API_BASE}/myamrita/auth-status/${encodeURIComponent(authId)}`, { method: 'GET' }, 10_000);
  const body = await readBody(response);
  return { ok: response.ok, status: response.status, body };
}

export async function cancelMyAmritaAuth(authId: string): Promise<void> {
  try {
    await fetchWithTimeout(`${API_BASE}/myamrita/auth/${encodeURIComponent(authId)}/cancel`, { method: 'POST' }, 10_000);
  } catch { /* best effort */ }
}

export function myAmritaAuthEventsUrl(authId: string): string {
  return `${API_BASE}/myamrita/auth-status/${encodeURIComponent(authId)}/events`;
}

export async function getMyAmritaSession(token: string): Promise<MyAmritaApiResult<MyAmritaConnectionData>> {
  const response = await fetchWithTimeout(`${API_BASE}/myamrita/session`, { headers: authHeaders(token) }, 15_000);
  const body = await readBody(response);
  return {
    ok: response.ok && !!body?.success,
    status: response.status,
    data: response.ok && body?.success ? body : null,
    code: body?.code,
    error: body?.error,
  };
}

export async function refreshMyAmritaSession(token: string, term?: string): Promise<MyAmritaApiResult<MyAmritaConnectionData>> {
  const response = await fetchWithTimeout(`${API_BASE}/myamrita/refresh`, {
    method: 'POST',
    headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify(term ? { term } : {}),
  }, 60_000);
  const body = await readBody(response);
  return {
    ok: response.ok && !!body?.success,
    status: response.status,
    data: response.ok && body?.success ? body : null,
    code: body?.code,
    error: body?.error,
  };
}

export async function disconnectMyAmritaSession(token: string): Promise<void> {
  try {
    await fetchWithTimeout(`${API_BASE}/myamrita/disconnect`, {
      method: 'POST',
      headers: authHeaders(token),
    }, 15_000);
  } catch { /* best effort; local connection is cleared regardless */ }
}
