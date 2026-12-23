import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, ArrowLeft, Bookmark, Check, Cloud, ExternalLink, Loader2, ShieldCheck,
} from 'lucide-react';
import { Button } from './ui/Button';
import { API_BASE } from '../lib/api';
import {
  cancelMyAmritaAuth,
  getMyAmritaAuthStatus,
  myAmritaAuthEventsUrl,
  startMyAmritaConnect,
  type MyAmritaAuthPhase,
  type MyAmritaAuthStatus,
  type MyAmritaConnectionData,
} from '../lib/myAmritaApi';

type UiPhase = 'idle' | 'starting' | MyAmritaAuthPhase;

const PENDING_AUTH_KEY = 'aums-ui:myamrita-pending-auth:2';
const DEFAULT_PORTAL_URL = 'https://students.amrita.edu/client/class-attendance';

interface PendingAuth {
  authId: string;
  remember: boolean;
  portalUrl: string;
  createdAt: number;
}

function readPendingAuth(): PendingAuth | null {
  try {
    const raw = sessionStorage.getItem(PENDING_AUTH_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw);
    if (
      !value
      || typeof value.authId !== 'string'
      || !/^[a-f0-9]{32}$/.test(value.authId)
      || typeof value.createdAt !== 'number'
      || Date.now() - value.createdAt > 16 * 60 * 1000
    ) {
      sessionStorage.removeItem(PENDING_AUTH_KEY);
      return null;
    }
    return {
      authId: value.authId,
      remember: value.remember !== false,
      portalUrl: typeof value.portalUrl === 'string' && value.portalUrl.startsWith('https://students.amrita.edu')
        ? value.portalUrl
        : DEFAULT_PORTAL_URL,
      createdAt: value.createdAt,
    };
  } catch {
    return null;
  }
}

function clearPendingAuth(): void {
  try { sessionStorage.removeItem(PENDING_AUTH_KEY); } catch { /* storage unavailable */ }
}

function writePendingAuth(value: PendingAuth): void {
  try { sessionStorage.setItem(PENDING_AUTH_KEY, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

/** True when this tab has a recent sign-in attempt that can be resumed. */
export function hasPendingMyAmritaAuth(): boolean {
  return readPendingAuth() !== null;
}

/**
 * The bookmarklet runs on the Student Portal page in the student's own browser.
 * The portal tab is opened with the name `aums-pair-<authId>` so the bookmark
 * can attach the portal cookie to the matching connection attempt.
 */
function buildBookmarklet(): string {
  const endpoint = new URL(`${API_BASE}/myamrita/session/import`, window.location.origin).href;
  return `javascript:(()=>{try{const m=/^aums-pair-([a-f0-9]{32})$/.exec(window.name);if(!m){alert('Start Connect MyAmrita in AUMS UI first, then click this bookmark on the Student Portal.');return;}const f=document.createElement('form');f.method='POST';f.action=${JSON.stringify(endpoint)};const add=(n,v)=>{const i=document.createElement('input');i.type='hidden';i.name=n;i.value=v;f.appendChild(i);};add('pairingId',m[1]);add('cookie',document.cookie);document.body.appendChild(f);f.submit();}catch(e){alert('Could not connect MyAmrita. Return to AUMS UI and try again.');}})()`;
}

interface MyAmritaConnectProps {
  onComplete: (data: MyAmritaConnectionData, token: string, remember?: boolean) => void;
  onBack?: () => void;
  onCancel?: () => void;
  initialError?: string | null;
  initialRemember?: boolean;
  embedded?: boolean;
  mode?: 'login' | 'reconnect';
}

export function MyAmritaConnect({
  onComplete,
  onBack,
  onCancel,
  initialError = null,
  initialRemember = true,
  embedded = false,
  mode = 'login',
}: MyAmritaConnectProps) {
  const [remember, setRemember] = useState(initialRemember);
  const [phase, setPhase] = useState<UiPhase>('idle');
  const [portalUrl, setPortalUrl] = useState(DEFAULT_PORTAL_URL);
  const [pairingId, setPairingId] = useState('');
  const [error, setError] = useState<string | null>(initialError);
  const [submitting, setSubmitting] = useState(false);
  const [bookmarkCopied, setBookmarkCopied] = useState(false);

  const authIdRef = useRef<string | null>(null);
  const statusSourceRef = useRef<EventSource | null>(null);
  const applyStatusRef = useRef<(status: MyAmritaAuthStatus) => void>(() => {});
  const mountedRef = useRef(true);

  const bookmarkletHref = useMemo(() => buildBookmarklet(), []);

  const closeStatusSource = useCallback(() => {
    statusSourceRef.current?.close();
    statusSourceRef.current = null;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      closeStatusSource();
      // The connection attempt can resume after navigation/reload; explicit
      // Cancel and the server-side 15-minute expiry handle abandoned attempts.
    };
  }, [closeStatusSource]);

  useEffect(() => {
    if (initialError) setError(initialError);
  }, [initialError]);

  useEffect(() => {
    if (!bookmarkCopied) return;
    const timer = setTimeout(() => setBookmarkCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [bookmarkCopied]);

  const applyStatus = useCallback((status: MyAmritaAuthStatus) => {
    if (!authIdRef.current) return;
    if (status.phase === 'complete') {
      closeStatusSource();
      authIdRef.current = null;
      clearPendingAuth();
      if (status.sessionId && status.data) {
        onComplete(status.data, status.sessionId, remember);
      } else {
        setPhase('failed');
        setError('MyAmrita connected, but your session could not be saved. Please try again.');
      }
      return;
    }
    if (status.phase === 'failed' || status.phase === 'timeout' || status.phase === 'cancelled') {
      closeStatusSource();
      authIdRef.current = null;
      clearPendingAuth();
      setPhase(status.phase);
      setError(status.error || (status.phase === 'timeout'
        ? 'The connection session expired. Please try again.'
        : status.phase === 'cancelled'
          ? 'Connection was cancelled.'
          : 'MyAmrita did not connect. Please try again.'));
      return;
    }
    setError(null);
    setPhase(status.phase);
  }, [closeStatusSource, onComplete, remember]);

  applyStatusRef.current = applyStatus;

  const connectStatusEvents = useCallback((authId: string) => {
    closeStatusSource();
    const source = new EventSource(myAmritaAuthEventsUrl(authId));
    statusSourceRef.current = source;
    let checking = false;

    const checkStatusOnce = async () => {
      if (checking || authIdRef.current !== authId) return;
      checking = true;
      try {
        const { ok, status, body } = await getMyAmritaAuthStatus(authId);
        if (!mountedRef.current || authIdRef.current !== authId) return;
        if (status === 404) {
          source.close();
          if (statusSourceRef.current === source) statusSourceRef.current = null;
          authIdRef.current = null;
          clearPendingAuth();
          setPhase('failed');
          setError(body?.error || 'The connection session expired. Please start again.');
        } else if (ok && body) {
          applyStatusRef.current(body);
        }
      } catch { /* keep the stream reconnecting */ }
      finally { checking = false; }
    };

    source.onmessage = (event) => {
      if (!mountedRef.current || authIdRef.current !== authId) return;
      try {
        const status = JSON.parse(event.data) as MyAmritaAuthStatus;
        if (status && typeof status.phase === 'string') applyStatusRef.current(status);
      } catch { /* ignore malformed event */ }
    };
    source.onerror = () => {
      if (!mountedRef.current || authIdRef.current !== authId) return;
      void checkStatusOnce();
    };
  }, [closeStatusSource]);

  // Resume an in-progress connection after a reload or navigation.
  useEffect(() => {
    const pending = readPendingAuth();
    if (!pending) return;
    authIdRef.current = pending.authId;
    setPairingId(pending.authId);
    setPortalUrl(pending.portalUrl);
    setRemember(pending.remember);
    setPhase('waiting-browser');
    connectStatusEvents(pending.authId);
  }, [connectStatusEvents]);

  // Mobile browsers can suspend EventSource while the student switches tabs or
  // apps; check once when the page becomes visible again.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      const authId = authIdRef.current;
      if (!authId) return;
      getMyAmritaAuthStatus(authId).then(({ ok, status, body }) => {
        if (!mountedRef.current || authIdRef.current !== authId) return;
        if (status === 404) {
          closeStatusSource();
          authIdRef.current = null;
          clearPendingAuth();
          setPhase('failed');
          setError(body?.error || 'The connection session expired. Please start again.');
        } else if (ok && body) {
          applyStatusRef.current(body);
        }
      }).catch(() => { /* stream will recover */ });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [closeStatusSource]);

  const handleStart = async () => {
    if (submitting) return;
    setError(null);
    setBookmarkCopied(false);
    setSubmitting(true);
    setPhase('starting');
    try {
      const { body } = await startMyAmritaConnect(remember);
      if (!mountedRef.current) return;
      if (!body.success || !body.authId) {
        setPhase('idle');
        setError(body.error || 'Unable to start MyAmrita connection. Please try again.');
        return;
      }
      const nextPortalUrl = body.portalUrl && body.portalUrl.startsWith('https://students.amrita.edu')
        ? body.portalUrl
        : DEFAULT_PORTAL_URL;
      authIdRef.current = body.authId;
      setPairingId(body.authId);
      setPortalUrl(nextPortalUrl);
      writePendingAuth({
        authId: body.authId,
        remember,
        portalUrl: nextPortalUrl,
        createdAt: Date.now(),
      });
      setPhase('waiting-browser');
      connectStatusEvents(body.authId);
    } catch (err: any) {
      if (!mountedRef.current) return;
      setPhase('idle');
      setError(err?.name === 'AbortError'
        ? 'Starting the connection took too long. Please try again.'
        : 'Could not reach AUMS. Check your connection and try again.');
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const cancelActiveFlow = useCallback((notifyParent = false) => {
    closeStatusSource();
    const authId = authIdRef.current;
    authIdRef.current = null;
    clearPendingAuth();
    if (authId) cancelMyAmritaAuth(authId).catch(() => {});
    setSubmitting(false);
    setPairingId('');
    setPortalUrl(DEFAULT_PORTAL_URL);
    setError(null);
    setBookmarkCopied(false);
    setPhase('idle');
    if (notifyParent) onCancel?.();
  }, [closeStatusSource, onCancel]);

  const handleBack = () => {
    if (authIdRef.current || submitting) cancelActiveFlow(false);
    onBack?.();
  };

  const handleRetry = () => {
    setError(null);
    setPairingId('');
    setPortalUrl(DEFAULT_PORTAL_URL);
    setPhase('idle');
  };

  const handleCopyBookmarklet = async () => {
    try {
      await navigator.clipboard.writeText(bookmarkletHref);
      setBookmarkCopied(true);
    } catch { /* clipboard may be unavailable */ }
  };

  const activeFlow = phase === 'starting' || phase === 'waiting-browser' || phase === 'connecting' || phase === 'retrieving';
  const isErrorState = phase === 'failed' || phase === 'timeout' || phase === 'cancelled';
  const flowTitle = phase === 'waiting-browser'
    ? 'Sign in to MyAmrita'
    : phase === 'connecting'
      ? 'Connecting to MyAmrita'
      : phase === 'retrieving'
        ? 'Retrieving academic information'
        : 'Preparing MyAmrita connection';
  const flowBody = phase === 'waiting-browser'
    ? 'Sign in on MyAmrita’s official page in the new tab. Your Microsoft password and Authenticator approval stay with Microsoft.'
    : phase === 'connecting'
      ? 'Verifying your Student Portal session…'
      : phase === 'retrieving'
        ? 'Loading attendance, academic profile and recorded absences…'
        : 'This only takes a moment.';

  const idleView = (
    <div className="space-y-5">
      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-rose-300/50 bg-rose-500/10 p-3 text-sm text-rose-600 dark:text-rose-400" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{error}</span>
        </div>
      )}

      <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border bg-surface-raised p-3 text-sm">
        <input
          type="checkbox"
          checked={remember}
          onChange={(event) => setRemember(event.target.checked)}
          disabled={submitting}
          className="mt-0.5 h-4 w-4 accent-brand-500"
        />
        <span>
          <span className="block font-medium text-ink">Keep me signed in on this device</span>
          <span className="block text-xs text-ink-faint">Choose off if you’re using a shared computer.</span>
        </span>
      </label>

      <div className="flex flex-col gap-3 sm:flex-row">
        <Button type="button" className="min-h-[44px] flex-1 py-3" loading={submitting} onClick={handleStart}>
          {submitting ? 'Preparing connection…' : 'Continue with MyAmrita'}
        </Button>
        {onCancel && (
          <Button type="button" variant="secondary" className="min-h-[44px]" onClick={() => cancelActiveFlow(true)} disabled={submitting}>
            Cancel
          </Button>
        )}
      </div>

      <div className="flex items-start gap-2 rounded-lg bg-ink/[0.04] p-3 text-xs text-ink-soft dark:bg-white/[0.04]">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" aria-hidden />
        <span>You’ll sign in on MyAmrita’s official MyAmrita/Microsoft page. Your password and Authenticator approval never pass through AUMS.</span>
      </div>
    </div>
  );

  const flowView = activeFlow && (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-500/10 text-brand-500">
          {phase === 'waiting-browser'
            ? <ShieldCheck className="h-5 w-5" aria-hidden />
            : <Loader2 className="h-5 w-5 animate-spin" aria-hidden />}
        </div>
        <div>
          <h2 className="font-display text-lg font-bold text-ink" aria-live="polite">{flowTitle}</h2>
          <p className="text-sm text-ink-soft">{flowBody}</p>
        </div>
      </div>

      {phase === 'waiting-browser' && (
        <div className="space-y-4 rounded-xl border border-brand-400/40 bg-brand-500/5 p-4 sm:p-5" role="status" aria-live="polite">
          <ol className="space-y-4">
            <li className="flex gap-3">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-brand-500/15 text-sm font-bold text-brand-600 dark:text-brand-300">1</span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-ink">Sign in to MyAmrita</p>
                <p className="mt-1 text-sm text-ink-soft">
                  Complete Microsoft sign-in and any Authenticator prompt in the new tab. Continue until you reach your Student Portal.
                </p>
                <a
                  href={portalUrl}
                  target={`aums-pair-${pairingId}`}
                  rel="noopener noreferrer"
                  className="btn-primary mt-3 inline-flex min-h-[44px] items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:ring-offset-2"
                >
                  Open MyAmrita sign-in <ExternalLink className="h-4 w-4" aria-hidden />
                </a>
              </div>
            </li>
            <li className="flex gap-3">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-brand-500/15 text-sm font-bold text-brand-600 dark:text-brand-300">2</span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-ink">Connect your Student Portal</p>
                <p className="mt-1 text-sm text-ink-soft">
                  On the Student Portal tab, click your saved <strong className="font-semibold text-ink">Connect to AUMS</strong> bookmark.
                  First time? Drag this button to your bookmarks bar now, then click that bookmark on the Student Portal tab.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <a
                    href={bookmarkletHref}
                    draggable
                    onClick={(event) => event.preventDefault()}
                    onDragStart={(event) => event.dataTransfer.setData('text/uri-list', bookmarkletHref)}
                    title="Drag this button to your bookmarks bar"
                    className="btn-secondary inline-flex min-h-[44px] cursor-grab items-center justify-center gap-2 px-4 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:ring-offset-2"
                  >
                    <Bookmark className="h-4 w-4" aria-hidden /> Connect to AUMS
                  </a>
                  <Button type="button" variant="secondary" className="min-h-[44px]" onClick={handleCopyBookmarklet}>
                    {bookmarkCopied ? <Check className="h-4 w-4" aria-hidden /> : <Bookmark className="h-4 w-4" aria-hidden />}
                    {bookmarkCopied ? 'Copied' : 'Copy bookmark'}
                  </Button>
                </div>
                <p className="mt-2 text-xs text-ink-faint">
                  Already saved it? Just click that bookmark while you’re on the Student Portal page.
                </p>
              </div>
            </li>
          </ol>
          <p className="text-center text-xs text-ink-faint">
            This page updates automatically once connected — no need to refresh.
          </p>
        </div>
      )}

      {(phase === 'connecting' || phase === 'retrieving') && (
        <div className="flex items-center gap-2 text-sm text-ink-soft" role="status" aria-live="polite">
          <Loader2 className="h-4 w-4 animate-spin text-brand-500" aria-hidden />
          <span>
            {phase === 'connecting' ? 'Verifying your Student Portal session…' : 'Fetching your latest reports…'}
          </span>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" className="min-h-[44px]" onClick={() => cancelActiveFlow(!!onCancel)}>
          {onCancel ? 'Cancel' : 'Cancel connection'}
        </Button>
      </div>
    </div>
  );

  const errorView = isErrorState && (
    <div className="space-y-4">
      <div className="flex items-start gap-2 rounded-lg border border-rose-300/50 bg-rose-500/10 p-3 text-sm text-rose-600 dark:text-rose-400" role="alert">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>{error || 'Connection did not complete. Please try again.'}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" className="min-h-[44px]" onClick={handleRetry}>
          Try again
        </Button>
        {onCancel && (
          <Button type="button" variant="secondary" className="min-h-[44px]" onClick={() => cancelActiveFlow(true)}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  );

  const content = (
    <>
      {onBack && (
        <div className="mb-5 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleBack}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg px-2 text-sm font-medium text-ink-soft transition hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden /> All providers
          </button>
        </div>
      )}

      {!embedded && (
        <div className="mb-7 flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-500/10 text-brand-500">
            <Cloud className="h-6 w-6" aria-hidden />
          </div>
          <h1 className="mt-4 font-display text-2xl font-bold text-ink">
            {mode === 'reconnect' ? 'Reconnect MyAmrita' : 'Connect MyAmrita'}
          </h1>
          <p className="mt-1.5 max-w-sm text-sm text-ink-faint">
            Sign in with your university Microsoft account to view attendance, academic profile and recorded absences.
          </p>
        </div>
      )}

      {phase === 'idle' && idleView}
      {flowView}
      {errorView}
    </>
  );

  if (embedded) return <div className="space-y-2">{content}</div>;

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-aurora px-4 py-6 sm:px-6 sm:py-10">
      <div className="w-full max-w-md">
        <div className="glass rounded-xl p-6 shadow-pop sm:p-10">
          {content}
        </div>
      </div>
    </div>
  );
}
