export const OFFICIAL_LOGIN = 'https://my.amrita.edu/index/login';
const CONNECTED_KEY = 'aums-ui:myamrita-connected';
const SOURCE_KEY = 'aums-ui:attendance-source';
export type AttendanceSource = 'aums' | 'myamrita';

export function loadAttendanceSource(): AttendanceSource {
  try { return localStorage.getItem(SOURCE_KEY) === 'aums' ? 'aums' : 'myamrita'; }
  catch { return 'myamrita'; }
}

export function saveAttendanceSource(source: AttendanceSource) {
  try { localStorage.setItem(SOURCE_KEY, source); } catch { /* preference is optional */ }
}

export function loadMyAmritaConnection() {
  try { return localStorage.getItem(CONNECTED_KEY) === '1'; } catch { return false; }
}

export function saveMyAmritaConnection(connected: boolean) {
  try {
    localStorage.removeItem('aums-ui:myamrita-connector');
    if (connected) localStorage.setItem(CONNECTED_KEY, '1');
    else localStorage.removeItem(CONNECTED_KEY);
  } catch { /* browser storage is optional */ }
}

function publicStoreUrl(value: unknown, host: string) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && url.hostname === host && !url.username && !url.password) return url.href;
  } catch { /* invalid build configuration */ }
  return null;
}

export const storeLinks = {
  chrome: publicStoreUrl(import.meta.env.VITE_MYAMRITA_CHROME_STORE, 'chromewebstore.google.com'),
  edge: publicStoreUrl(import.meta.env.VITE_MYAMRITA_EDGE_STORE, 'microsoftedge.microsoft.com'),
};

export interface MyAmritaReport {
  terms: { id: string; name: string }[];
  selectedTermId: string;
  updatedAt: string;
  subjects: {
    courseId: string; className: string; courseCode: string; name: string; faculty: string[];
    totalClasses: number | null; attendedClasses: number | null; dutyLeave: number | null;
    absent: number | null; attendance: number | null; medicalLeave: number | null;
  }[];
}

export interface MyAmritaProfile {
  name: string; rollNumber: string; programme?: string; specialization?: string; batch?: string;
  school?: string; campus?: string; allotment?: string; applicationNumber?: string; phone?: string;
  email?: string; photo?: string;
}

export type MyAmritaAbsence = { courseId: string; dates: { date: string; period: string }[] };
type ConnectorAction = 'status' | 'connect' | 'attendance' | 'absences' | 'profile' | 'progress' | 'disconnect';
export type ConnectorStage = 'consent' | 'sign-in' | 'checking';
type ConnectorResponse = { success: boolean; error?: string; code?: string; pending?: boolean; stage?: ConnectorStage };

export function askConnector<T = Record<never, never>>(action: ConnectorAction, term?: string): Promise<T & ConnectorResponse> {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const receive = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== location.origin || event.data?.channel !== 'aums-ui:myamrita:response' || event.data.id !== id) return;
      clearTimeout(timer);
      window.removeEventListener('message', receive);
      const response = event.data.response as (T & ConnectorResponse) | undefined;
      if (response?.success === true) resolve(response);
      else reject(Object.assign(new Error(response?.error ?? 'The connector is not available. Install or enable it, then reload AUMS UI.'), { code: response?.code ?? 'MISSING' }));
    };
    const timer = setTimeout(() => {
      window.removeEventListener('message', receive);
      reject(Object.assign(new Error('The connector is not available. Install or enable it, then reload AUMS UI.'), { code: 'MISSING' }));
    }, action === 'status' ? 1500 : 4000);
    window.addEventListener('message', receive);
    window.postMessage({ channel: 'aums-ui:myamrita:request', id, message: { action, term } }, location.origin);
  });
}

export async function readMyAmritaReport({ interactive = false, term, onStage, signal }: {
  interactive?: boolean; term?: string; onStage?: (stage: ConnectorStage) => void; signal?: AbortSignal;
} = {}): Promise<MyAmritaReport> {
  const response = await runConnector<MyAmritaReport>(interactive ? 'connect' : 'attendance', interactive, term, onStage, signal);
  if (!Array.isArray(response.terms) || !Array.isArray(response.subjects) || !Number.isFinite(Date.parse(response.updatedAt))) throw new Error('The connector returned an invalid report.');
  return response;
}

export async function readMyAmritaProfile(onStage: (stage: ConnectorStage) => void, signal: AbortSignal) {
  const { profile } = await runConnector<{ profile: MyAmritaProfile }>('profile', true, undefined, onStage, signal);
  if (typeof profile?.name !== 'string' || typeof profile?.rollNumber !== 'string') throw new Error('The connector returned an invalid profile.');
  return profile;
}

export async function readMyAmritaAbsences(term: string, signal: AbortSignal) {
  const { selectedTermId, absences } = await runConnector<{ selectedTermId: string; absences: MyAmritaAbsence[] }>('absences', false, term, undefined, signal);
  if (selectedTermId !== term || !Array.isArray(absences)) throw new Error('The connector returned an invalid absent report.');
  return absences;
}

async function runConnector<T>(action: ConnectorAction, interactive: boolean, term?: string,
  onStage?: (stage: ConnectorStage) => void, signal?: AbortSignal) {
  const timeout = Date.now() + (interactive ? 8 * 60_000 : 30_000);
  let response = await askConnector<T>(action, term);
  while (response.pending) {
    signal?.throwIfAborted();
    if (Date.now() >= timeout) throw new Error('The connection timed out. Select Connect MyAmrita to try again.');
    onStage?.(response.stage ?? 'checking');
    await new Promise(resolve => setTimeout(resolve, response.stage === 'checking' ? 450 : 1500));
    signal?.throwIfAborted();
    response = await askConnector<T>('progress');
  }
  signal?.throwIfAborted();
  return response;
}