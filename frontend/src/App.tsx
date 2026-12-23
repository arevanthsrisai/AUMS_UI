import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useCurrentSemester } from './hooks/useCurrentSemester';
import { AnimatePresence, MotionConfig } from 'framer-motion';
import Login from './Login';
import { AppShell } from './components/layout/AppShell';
import { ToastProvider } from './components/ui/Toast';
import { CourseDetailsModal } from './components/CourseDetailsModal';
import { SpotlightSearch } from './components/SpotlightSearch';
import { MyAmritaSnapshotImport } from './components/MyAmritaSnapshotImport';
import { MyAmritaConnection } from './components/MyAmritaConnection';
import { Card } from './components/ui/Card';
import type { MyAmritaReport } from './lib/myAmrita';

// Route-level code splitting: only the active page's chunk (and its heavy
// vendor deps — recharts, d3) is downloaded, in parallel with the initial
// data fetch. Login and shared components stay eager: Login is the entry
// screen for signed-out users, and the modal/spotlight are kept eager so
// AnimatePresence exit animations keep working.
const LazyDashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const LazyAttendancePage = lazy(() => import('./pages/AttendancePage').then((m) => ({ default: m.AttendancePage })));
const LazyGpaPage = lazy(() => import('./pages/GpaPage').then((m) => ({ default: m.GpaPage })));
const LazyMarksPage = lazy(() => import('./pages/MarksPage').then((m) => ({ default: m.MarksPage })));
const LazyCalendarPage = lazy(() => import('./pages/CalendarPage').then((m) => ({ default: m.CalendarPage })));
const LazySettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));

const LazyMyAmritaAttendance = lazy(() => import('./pages/MyAmritaAttendancePage').then((m) => ({ default: m.MyAmritaAttendancePage })));

function PageFallback() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center" role="status" aria-live="polite" aria-label="Loading page">
      <div className="flex flex-col items-center gap-4">
        <div className="flex h-11 w-11 animate-pulse items-center justify-center rounded-lg bg-brand-500 text-base font-bold text-white">
          A
        </div>
        <div className="h-1.5 w-32 overflow-hidden rounded-full bg-ink/10 dark:bg-white/10">
          <div className="h-full w-1/3 animate-pulse rounded-full bg-brand-400/80" />
        </div>
      </div>
    </div>
  );
}
import type { NavKey } from './components/layout/Sidebar';
import type { AttendanceSubject } from './hooks/useAttendanceData';
import {
  loadSession,
  saveSession,
  clearCache,
  loadUiState,
  saveUiState,
  loadCache,
  saveCache,
  cacheKey,
} from './lib/storage';
import { API_BASE, fetchWithTimeout, isTimeout, isAuthError } from './lib/api';



interface LoginResponse {
  success: boolean;
  sessionId?: string;
  code?: string;
  error?: string;
}

export interface StudentProfile {
  name?: string;
  rollNumber?: string;
  registrationNumber?: string;
  programme?: string;
  branch?: string;
  semester?: string;
  batch?: string;
  section?: string;
  campus?: string;
  email?: string;
  phone?: string;
  mentor?: string;
  photo?: string;
}

interface ProfileData extends StudentProfile {
  success: boolean;
}

export type ProfileStatus = 'loading' | 'success' | 'error';

export interface GpaSummaryData {
  cgpa?: string;
  sgpa?: string;
  semester?: string;
  grades?: { semester: string; courseCode: string; courseName: string; academicTermPeriod: string; type: string; grade: string }[];
}

export default function App() {
  const [sessionId, setSessionId] = useState<string | null>(() => loadSession());
  const [snapshot, setSnapshot] = useState<MyAmritaReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState<boolean>(() => !!loadSession());
  const [active, setActive] = useState<NavKey>(() => {
    const ui = loadUiState();
    const v = ui?.active;
    const valid = v === 'dashboard' || v === 'attendance' || v === 'gpa' || v === 'marks' || v === 'calendar' || v === 'settings' ? v : 'dashboard';
    return valid as NavKey;
  });
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [profileStatus, setProfileStatus] = useState<ProfileStatus>('loading');
  const profileRetryRef = useRef(0);
  const [gpaSummary, setGpaSummary] = useState<GpaSummaryData | null>(null);
  const { semester: currentSemester } = useCurrentSemester(profile?.batch);
  const [openSubject, setOpenSubject] = useState<{ subject: AttendanceSubject; semesterId: string } | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  const handleLogin = async (username: string, password: string) => {
    setError(null);
    setLoading(true);
    try {
      const response = await fetchWithTimeout(`${API_BASE}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      }, 120_000);
      const data: LoginResponse = await response.json();
      if (data.success && data.sessionId) {
        saveSession(data.sessionId);
        setSessionId(data.sessionId);
        setActive('dashboard');
        setRestoring(false);
      } else {
        // Use code for deterministic error display
        if (isTimeout(data.code)) {
          setError('AUMS is taking too long to respond. Please try again.');
        } else if (isAuthError(data.code)) {
          setError(data.error || 'Invalid username or password.');
        } else {
          setError(data.error || 'Login failed');
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setError('AUMS is taking too long to respond. Please try again.');
      } else {
        setError('Unable to connect to server');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    if (sessionId) {
      try {
        await fetchWithTimeout(`${API_BASE}/logout`, {
          method: 'POST',
          headers: { 'x-session-id': sessionId },
        }, 15_000);
      } catch (err: any) {
        // ignore
      }
    }
    clearCache();
    setSessionId(null);
    setProfile(null);
    setProfileStatus('loading');
    profileRetryRef.current = 0;
    setGpaSummary(null);
    setOpenSubject(null);
    setError(null);
    setRestoring(false);
    setRestoreError(null);
  };

  const handleSessionExpired = useCallback(() => {
    clearCache();
    setSessionId(null);
    setProfile(null);
    setProfileStatus('loading');
    profileRetryRef.current = 0;
    setGpaSummary(null);
    setOpenSubject(null);
    setError('Your session expired. Please sign in again.');
    setRestoring(false);
  }, []);

  // Returns true when the profile was fetched and validated successfully.
  const loadProfile = useCallback(async (): Promise<boolean> => {
    if (!sessionId) return false;
    try {
      const res = await fetchWithTimeout(`${API_BASE}/profile`, { headers: { 'x-session-id': sessionId } }, 60_000);
      const data: ProfileData = await res.json();
      if (data.success && data.name && data.rollNumber) {
        saveCache(cacheKey.profile(sessionId), {
          name: data.name,
          rollNumber: data.rollNumber,
          registrationNumber: data.registrationNumber,
          programme: data.programme,
          branch: data.branch,
          semester: data.semester,
          batch: data.batch,
          section: data.section,
          campus: data.campus,
          email: data.email,
          phone: data.phone,
          mentor: data.mentor,
          photo: data.photo,
        } as StudentProfile);
        setProfile({
          name: data.name,
          rollNumber: data.rollNumber,
          registrationNumber: data.registrationNumber,
          programme: data.programme,
          branch: data.branch,
          semester: data.semester,
          batch: data.batch,
          section: data.section,
          campus: data.campus,
          email: data.email,
          phone: data.phone,
          mentor: data.mentor,
          photo: data.photo,
        });
        setProfileStatus('success');
        profileRetryRef.current = 0;
        return true;
      }
      setProfileStatus('error');
      return false;
    } catch (err: any) {
      setProfileStatus('error');
      return false;
    }
  }, [sessionId]);

  const loadGpaSummary = useCallback(async (semester?: number) => {
    if (!sessionId) return;
    try {
      const res = await fetchWithTimeout(`${API_BASE}/gpa?semester=${semester ?? 1}`, { headers: { 'x-session-id': sessionId } }, 60_000);
      const data = await res.json();
      if (data.success) {
        const summary: GpaSummaryData = {
          cgpa: data.currentCgpa,
          sgpa: data.semesterSgpa,
          semester: data.semester,
          grades: data.grades,
        };
        saveCache(cacheKey.gpa(sessionId), summary);
        setGpaSummary(summary);
      }
    } catch (err: any) {
      // non-fatal
    }
  }, [sessionId]);

  // The dashboard's GPA summary always shows Semester 1 (product decision;
  // CGPA is semester-independent). Fetched as soon as a session exists — no
  // need to wait for the profile/batch to compute the current semester.
  const gpaFetchedRef = useRef('');
  useEffect(() => {
    if (!sessionId || gpaFetchedRef.current === sessionId) return;
    gpaFetchedRef.current = sessionId;
    loadGpaSummary(1);
  }, [sessionId, loadGpaSummary]);

  // Restore cached data instantly, then validate the session and refresh.
  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cachedProfile = loadCache<StudentProfile>(cacheKey.profile(sessionId));
    if (cachedProfile) {
      setProfile(cachedProfile.data);
      setProfileStatus('success');
    }
    const cachedGpa = loadCache<GpaSummaryData>(cacheKey.gpa(sessionId));
    if (cachedGpa) setGpaSummary(cachedGpa.data);

    const attempt = async () => {
      const ok = await loadProfile();
      if (cancelled) return;
      if (!ok && profileRetryRef.current < 3) {
        profileRetryRef.current += 1;
        timer = setTimeout(attempt, 1000 * profileRetryRef.current);
      } else if (!ok) {
        clearCache();
        setSessionId(null);
        setProfile(null);
        setProfileStatus('loading');
        profileRetryRef.current = 0;
        setGpaSummary(null);
        setRestoring(false);
        setError('Unable to load profile. Please sign in again.');
      }
    };

    attempt();
    setRestoring(false);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [sessionId, loadProfile]);

  // Persist UI state (route etc.) whenever it changes.
  useEffect(() => {
    if (!sessionId) return;
    const ui = loadUiState() || {};
    saveUiState({ ...ui, active });
  }, [active, sessionId]);

  // Manual retry (used by the profile error banner).
  const retryProfile = useCallback(() => {
    setProfileStatus('loading');
    loadProfile();
  }, [loadProfile]);

  const handleNavigate = (key: NavKey) => {
    setActive(key);
  };

  const handleOpenSubject = (subject: AttendanceSubject, semesterId?: string) => {
    setOpenSubject({ subject, semesterId: semesterId || '' });
  };

  // Global Ctrl/Cmd+K opens Spotlight search.
  useEffect(() => {
    if (!sessionId) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sessionId]);

  if (restoring || loading) {
    return (
      <MotionConfig reducedMotion="user">
        <div className="flex min-h-screen items-center justify-center bg-aurora">
          <div className="flex flex-col items-center gap-5" role="status" aria-live="polite">
            <div className="flex h-12 w-12 animate-pulse items-center justify-center rounded-lg bg-brand-500 text-lg font-bold text-white shadow-pop">
              A
            </div>
            <p className="text-sm font-medium text-ink-soft">
              {restoring ? 'Restoring your session…' : 'Connecting to AUMS…'}
            </p>
          </div>
        </div>
      </MotionConfig>
    );
  }

  if (snapshot) return <MotionConfig reducedMotion="user">
    <main className="min-h-screen bg-aurora px-3 py-4 sm:px-6">
      <div className="mx-auto max-w-7xl space-y-4">
        <button type="button" className="btn-secondary min-h-[44px]" onClick={() => setSnapshot(null)}>Close saved snapshot</button>
        <Suspense fallback={<PageFallback />}><LazyMyAmritaAttendance report={snapshot} /></Suspense>
      </div>
    </main>
  </MotionConfig>;

  if (!sessionId) {
    return (
      <MotionConfig reducedMotion="user">
        <Login onLogin={handleLogin} error={error || restoreError || null} disabled={loading}
          alternative={<MyAmritaSnapshotImport onOpen={setSnapshot} />} />
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
    <ToastProvider>
      <AppShell
        active={active}
        title=""
        profile={profile ?? undefined}
        onNavigate={handleNavigate}
        onLogout={handleLogout}
        onSearchOpen={sessionId ? () => setSearchOpen(true) : undefined}
      >
        <Suspense fallback={<PageFallback />}>
        {active === 'dashboard' && sessionId && (
          <LazyDashboardPage
            sessionId={sessionId}
            profile={profile}
            profileStatus={profileStatus}
            onRetryProfile={retryProfile}
            gpaSummary={gpaSummary}
            onNavigate={setActive}
          />
        )}
        {active === 'attendance' && <LazyAttendancePage sessionId={sessionId} onOpenSubject={handleOpenSubject} preferredSemester={currentSemester ?? undefined} />}
        {active === 'gpa' && sessionId && (
          <LazyGpaPage
            sessionId={sessionId}
            onSessionExpired={handleSessionExpired}
            currentSemester={currentSemester ?? undefined}
          />
        )}
        {active === 'calendar' && <LazyCalendarPage sessionId={sessionId} preferredSemester={currentSemester ?? undefined} />}
        {active === 'marks' && sessionId && (
          <LazyMarksPage
            sessionId={sessionId}
            onSessionExpired={handleSessionExpired}
            preferredSemester={currentSemester ?? undefined}
          />
        )}
        {active === 'settings' && <div className="space-y-6">
          <Card><MyAmritaSnapshotImport onOpen={setSnapshot} /></Card>
          <Card>
            <MyAmritaConnection sessionId={sessionId} />
          </Card>
          <LazySettingsPage onLogout={handleLogout} aumsConnected={!!sessionId} profile={sessionId ? profile : null} />
        </div>}
        </Suspense>
      </AppShell>

      <AnimatePresence>
        {openSubject && sessionId && (
          <CourseDetailsModal
            sessionId={sessionId}
            semesterId={openSubject.semesterId}
            subject={openSubject.subject}
            onClose={() => setOpenSubject(null)}
            onSessionExpired={handleSessionExpired}
          />
        )}
      </AnimatePresence>

      {sessionId && <SpotlightSearch
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        sessionId={sessionId}
        profile={profile}
        gpaSummary={gpaSummary}
        onNavigate={setActive}
      />}
    </ToastProvider>
    </MotionConfig>
  );
}




