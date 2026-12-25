import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useCurrentSemester } from './hooks/useCurrentSemester';
import { AnimatePresence, MotionConfig } from 'framer-motion';
import { AppShell } from './components/layout/AppShell';
import { ToastProvider } from './components/ui/Toast';
import { CourseDetailsModal } from './components/CourseDetailsModal';
import { SpotlightSearch } from './components/SpotlightSearch';
import { ProviderLogin } from './components/ProviderLogin';
import { ProviderSwitcherCard } from './components/ProviderSwitcherCard';
import {
  clearMyAmritaToken,
  disconnectMyAmritaSession,
  getMyAmritaSession,
  loadActiveProvider,
  loadMyAmritaToken,
  refreshMyAmritaSession,
  saveActiveProvider,
  saveMyAmritaToken,
  type MyAmritaConnectionData,
  type ProviderId,
} from './lib/myAmritaApi';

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

const LazyMyAmritaDashboardPage = lazy(() => import('./pages/MyAmritaDashboardPage').then((m) => ({ default: m.MyAmritaDashboardPage })));
const LazyMyAmritaSettingsPage = lazy(() => import('./pages/MyAmritaSettingsPage').then((m) => ({ default: m.MyAmritaSettingsPage })));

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
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState<boolean>(() => !!loadSession());
  const [activeProvider, setActiveProvider] = useState<ProviderId | null>(() => {
    const stored = loadActiveProvider();
    const hasAums = !!loadSession();
    const hasMyAmrita = !!loadMyAmritaToken();
    if (stored === 'myamrita' && hasMyAmrita) return 'myamrita';
    if (stored === 'aums' && hasAums) return 'aums';
    if (hasAums) return 'aums';
    if (hasMyAmrita) return 'myamrita';
    return null;
  });
  const [myAmritaToken, setMyAmritaToken] = useState<string | null>(() => loadMyAmritaToken());
  const [myAmritaData, setMyAmritaData] = useState<MyAmritaConnectionData | null>(null);
  const [myAmritaRestoring, setMyAmritaRestoring] = useState<boolean>(() => !!loadMyAmritaToken());
  const [myAmritaRestoreError, setMyAmritaRestoreError] = useState<string | null>(null);
  const [myAmritaRefreshing, setMyAmritaRefreshing] = useState(false);
  const [myAmritaError, setMyAmritaError] = useState<string | null>(null);
  const myAmritaRestoreRef = useRef(false);
  const myAmritaRefreshRef = useRef(false);
  const autoRefreshKeyRef = useRef('');
  const activeProviderRef = useRef<ProviderId | null>(activeProvider);
  const myAmritaDataRef = useRef<MyAmritaConnectionData | null>(null);
  useEffect(() => { activeProviderRef.current = activeProvider; }, [activeProvider]);
  useEffect(() => { myAmritaDataRef.current = myAmritaData; }, [myAmritaData]);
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
        setError(null);
        setActiveProvider('aums');
        saveActiveProvider('aums');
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
    if (myAmritaData) {
      setActiveProvider('myamrita');
      saveActiveProvider('myamrita');
      setActive('dashboard');
    } else {
      setActiveProvider(null);
      saveActiveProvider(null);
    }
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
    if (myAmritaData) {
      setActiveProvider('myamrita');
      saveActiveProvider('myamrita');
      setActive('dashboard');
    } else {
      setActiveProvider(null);
      saveActiveProvider(null);
    }
  }, [myAmritaData]);

  const reportErrorSummary = (data: MyAmritaConnectionData): string | null => {
    const messages = Array.from(new Set(Object.values(data.reportErrors || {}).filter((v): v is string => !!v)));
    return messages.length ? messages.join(' ') : null;
  };

  const restoreMyAmrita = useCallback(async (tokenOverride?: string): Promise<boolean> => {
    const token = tokenOverride || loadMyAmritaToken();
    if (!token) {
      setMyAmritaRestoring(false);
      return false;
    }
    if (myAmritaRestoreRef.current) return false;
    myAmritaRestoreRef.current = true;
    setMyAmritaRestoring(true);
    setMyAmritaRestoreError(null);
    let failure: string | null = null;
    try {
      const res = await getMyAmritaSession(token);
      if (res.ok && res.data) {
        setMyAmritaToken(token);
        setMyAmritaData(res.data);
        setMyAmritaRestoreError(null);
        return true;
      }
      if (res.status === 404 || res.status === 401) {
        clearMyAmritaToken();
        setMyAmritaToken(null);
        setMyAmritaData(null);
      } else {
        failure = res.error || 'Unable to restore your saved MyAmrita connection. Please try again.';
        setMyAmritaRestoreError(failure);
      }
    } catch {
      failure = 'Unable to reach the server to restore your MyAmrita connection.';
      setMyAmritaRestoreError(failure);
    } finally {
      myAmritaRestoreRef.current = false;
      setMyAmritaRestoring(false);
    }
    if (failure && activeProviderRef.current === 'myamrita') {
      const fallback: ProviderId | null = loadSession() ? 'aums' : null;
      setActiveProvider(fallback);
      saveActiveProvider(fallback);
    }
    return false;
  }, []);

  const refreshMyAmrita = useCallback(async (term?: string) => {
    const token = myAmritaToken || loadMyAmritaToken();
    if (!token || myAmritaRefreshRef.current) return;
    myAmritaRefreshRef.current = true;
    setMyAmritaRefreshing(true);
    setMyAmritaError(null);
    try {
      const res = await refreshMyAmritaSession(token, term);
      if (res.ok && res.data) {
        setMyAmritaToken(token);
        setMyAmritaData(res.data);
        setMyAmritaError(res.data.needsReconnect ? null : reportErrorSummary(res.data));
      } else if (res.status === 404 || res.status === 401) {
        clearMyAmritaToken();
        setMyAmritaToken(null);
        setMyAmritaError(null);
        setMyAmritaData(prev => (prev ? { ...prev, needsReconnect: true } : prev));
      } else {
        setMyAmritaError(res.error || 'Could not refresh MyAmrita. Showing your last saved reports.');
      }
    } catch (err: any) {
      setMyAmritaError(err?.name === 'AbortError'
        ? 'Refreshing took too long. Showing your last saved reports.'
        : 'Could not reach the server to refresh MyAmrita. Showing your last saved reports.');
    } finally {
      myAmritaRefreshRef.current = false;
      setMyAmritaRefreshing(false);
    }
  }, [myAmritaToken]);

  const handleMyAmritaConnected = useCallback((data: MyAmritaConnectionData, token: string, remember = data.remember !== false) => {
    const persist = remember !== false;
    saveMyAmritaToken(token, persist);
    setMyAmritaData({ ...data, remember: persist });
    setMyAmritaToken(token);
    setMyAmritaError(null);
    setMyAmritaRestoreError(null);
    autoRefreshKeyRef.current = token;
    setActiveProvider('myamrita');
    saveActiveProvider('myamrita');
    setActive('dashboard');
  }, []);

  const handleMyAmritaDisconnect = useCallback(async () => {
    const token = myAmritaToken || loadMyAmritaToken();
    clearMyAmritaToken();
    setMyAmritaToken(null);
    setMyAmritaData(null);
    setMyAmritaError(null);
    setMyAmritaRestoreError(null);
    autoRefreshKeyRef.current = '';
    if (token) await disconnectMyAmritaSession(token).catch(() => {});
    const fallback: ProviderId | null = sessionId ? 'aums' : null;
    setActiveProvider(fallback);
    saveActiveProvider(fallback);
    if (fallback === 'aums') setActive('dashboard');
  }, [myAmritaToken, sessionId]);

  const handleSwitchToAums = () => {
    setActiveProvider('aums');
    setActive('dashboard');
    if (sessionId) saveActiveProvider('aums');
  };

  const handleSwitchToMyAmrita = () => {
    if (myAmritaData) {
      setActiveProvider('myamrita');
      saveActiveProvider('myamrita');
      setActive('dashboard');
      return;
    }
    setActiveProvider('myamrita');
    const token = loadMyAmritaToken();
    if (token && !myAmritaRestoreRef.current) restoreMyAmrita(token);
  };

  useEffect(() => {
    const token = loadMyAmritaToken();
    if (!token) {
      setMyAmritaRestoring(false);
      return;
    }
    restoreMyAmrita(token);
  }, [restoreMyAmrita]);

  useEffect(() => {
    if (activeProvider !== 'myamrita' || !myAmritaData || !myAmritaToken) return;
    if (myAmritaData.needsReconnect || myAmritaRefreshing) return;
    if (autoRefreshKeyRef.current === myAmritaToken) return;
    autoRefreshKeyRef.current = myAmritaToken;
    const last = myAmritaData.lastSuccessfulRefresh ? Date.parse(myAmritaData.lastSuccessfulRefresh) : 0;
    if (!last || Date.now() - last > 10 * 60 * 1000) refreshMyAmrita(myAmritaData.selectedTermId || undefined);
  }, [activeProvider, myAmritaData, myAmritaToken, myAmritaRefreshing, refreshMyAmrita]);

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
        const fallback: ProviderId | null = myAmritaDataRef.current ? 'myamrita' : null;
        if (activeProviderRef.current === 'aums') {
          setActiveProvider(fallback);
          saveActiveProvider(fallback);
        }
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

  const showMyAmritaSplash = activeProvider === 'myamrita' && myAmritaRestoring && !!myAmritaToken && !myAmritaData;
  if (showMyAmritaSplash || (activeProvider === 'aums' && restoring)) {
    return (
      <MotionConfig reducedMotion="user">
        <div className="flex min-h-screen items-center justify-center bg-aurora">
          <div className="flex flex-col items-center gap-5" role="status" aria-live="polite">
            <div className="flex h-12 w-12 animate-pulse items-center justify-center rounded-lg bg-brand-500 text-lg font-bold text-white shadow-pop">
              A
            </div>
            <p className="text-sm font-medium text-ink-soft">
              {showMyAmritaSplash ? 'Restoring your MyAmrita connection…' : 'Restoring your session…'}
            </p>
          </div>
        </div>
      </MotionConfig>
    );
  }

  const providerLogin = (
    <ProviderLogin
      key={activeProvider ?? 'chooser'}
      initialProvider={activeProvider}
      onAumsLogin={handleLogin}
      aumsError={error || restoreError || null}
      aumsDisabled={loading}
      aumsConnected={!!sessionId}
      onResumeAums={() => {
        if (sessionId) {
          setActiveProvider('aums');
          saveActiveProvider('aums');
          setActive('dashboard');
        }
      }}
      myAmritaConnected={!!myAmritaData}
      onResumeMyAmrita={() => {
        if (myAmritaData) {
          setActiveProvider('myamrita');
          saveActiveProvider('myamrita');
          setActive('dashboard');
        }
      }}
      onMyAmritaComplete={handleMyAmritaConnected}
      myAmritaRestoreError={myAmritaRestoreError}
      onRetryMyAmritaRestore={async () => {
        const restored = await restoreMyAmrita();
        if (restored) {
          setActiveProvider('myamrita');
          saveActiveProvider('myamrita');
          setActive('dashboard');
        }
      }}
      retryingMyAmrita={myAmritaRestoring}
    />
  );

  if (activeProvider === 'myamrita' && myAmritaData) {
    const myAmritaActive: NavKey = active === 'settings' ? 'settings' : 'dashboard';
    return (
      <MotionConfig reducedMotion="user">
        <ToastProvider>
          <AppShell
            active={myAmritaActive}
            title=""
            profile={{ name: myAmritaData.profile?.name, rollNumber: myAmritaData.profile?.rollNumber }}
            onNavigate={handleNavigate}
            onLogout={handleMyAmritaDisconnect}
            features={['dashboard', 'settings']}
          >
            <Suspense fallback={<PageFallback />}>
              {myAmritaActive === 'settings' ? (
                <LazyMyAmritaSettingsPage
                  data={myAmritaData}
                  busy={myAmritaRefreshing}
                  hasAumsSession={!!sessionId}
                  onRefresh={() => refreshMyAmrita(myAmritaData.selectedTermId || undefined)}
                  onDisconnect={handleMyAmritaDisconnect}
                  onSwitchToAums={handleSwitchToAums}
                  onReconnectComplete={handleMyAmritaConnected}
                />
              ) : (
                <LazyMyAmritaDashboardPage
                  data={myAmritaData}
                  busy={myAmritaRefreshing}
                  error={myAmritaError}
                  onRefresh={(term) => refreshMyAmrita(term)}
                  onSelectTerm={(term) => refreshMyAmrita(term)}
                  onReconnectComplete={handleMyAmritaConnected}
                />
              )}
            </Suspense>
          </AppShell>
        </ToastProvider>
      </MotionConfig>
    );
  }

  if (activeProvider !== 'aums' || !sessionId) {
    return <MotionConfig reducedMotion="user">{providerLogin}</MotionConfig>;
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
          <ProviderSwitcherCard
            active="aums"
            aumsConnected={!!sessionId}
            myAmritaStatus={myAmritaData ? (myAmritaData.needsReconnect ? 'reconnect' : 'connected') : 'disconnected'}
            onSwitchToAums={() => {}}
            onSwitchToMyAmrita={handleSwitchToMyAmrita}
          />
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




