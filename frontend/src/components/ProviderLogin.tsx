import { useState } from 'react';
import { AlertCircle, ArrowRight, Cloud, GraduationCap, RefreshCw } from 'lucide-react';
import Login from '../Login';
import { hasPendingMyAmritaAuth, MyAmritaConnect } from './MyAmritaConnect';
import type { MyAmritaConnectionData, ProviderId } from '../lib/myAmritaApi';

interface ProviderLoginProps {
  onAumsLogin: (username: string, password: string) => void;
  aumsError: string | null;
  aumsDisabled?: boolean;
  aumsConnected?: boolean;
  onResumeAums?: () => void;
  myAmritaConnected?: boolean;
  onResumeMyAmrita?: () => void;
  onMyAmritaComplete: (data: MyAmritaConnectionData, token: string, remember?: boolean) => void;
  initialProvider?: ProviderId | null;
  myAmritaRestoreError?: string | null;
  onRetryMyAmritaRestore?: () => void;
  retryingMyAmrita?: boolean;
}

export function ProviderLogin({
  onAumsLogin,
  aumsError,
  aumsDisabled = false,
  aumsConnected = false,
  onResumeAums,
  myAmritaConnected = false,
  onResumeMyAmrita,
  onMyAmritaComplete,
  initialProvider = null,
  myAmritaRestoreError = null,
  onRetryMyAmritaRestore,
  retryingMyAmrita = false,
}: ProviderLoginProps) {
  const [selection, setSelection] = useState<'chooser' | ProviderId>(
    () => initialProvider ?? (hasPendingMyAmritaAuth() ? 'myamrita' : 'chooser')
  );

  if (selection === 'aums') {
    return (
      <Login
        onLogin={onAumsLogin}
        error={aumsError}
        disabled={aumsDisabled}
        onBack={() => setSelection('chooser')}
      />
    );
  }

  if (selection === 'myamrita') {
    return (
      <MyAmritaConnect
        onComplete={onMyAmritaComplete}
        onBack={() => setSelection('chooser')}
        initialError={myAmritaRestoreError}
      />
    );
  }

  const chooseProvider = (provider: ProviderId) => {
    if (provider === 'aums' && aumsConnected && onResumeAums) {
      onResumeAums();
      return;
    }
    if (provider === 'myamrita' && myAmritaConnected && onResumeMyAmrita) {
      onResumeMyAmrita();
      return;
    }
    setSelection(provider);
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-aurora px-4 py-8 sm:px-6">
      <div className="w-full max-w-2xl">
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-500 text-lg font-bold text-white shadow-pop">
            A
          </div>
          <h1 className="mt-4 font-display text-2xl font-bold text-ink sm:text-3xl">Welcome to AUMS</h1>
          <p className="mt-2 max-w-md text-sm text-ink-soft">
            Connect your university account to see your attendance, academic profile and recorded absences in one place.
          </p>
        </div>

        {myAmritaRestoreError && (
          <div className="mb-5 flex flex-col gap-3 rounded-xl border border-amber-300/60 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-300 sm:flex-row sm:items-center sm:justify-between" role="alert">
            <span>{myAmritaRestoreError}</span>
            {onRetryMyAmritaRestore && (
              <button
                type="button"
                onClick={onRetryMyAmritaRestore}
                disabled={retryingMyAmrita}
                className="btn-secondary min-h-[44px] shrink-0"
              >
                <RefreshCw className={retryingMyAmrita ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} aria-hidden />
                {retryingMyAmrita ? 'Trying again…' : 'Try again'}
              </button>
            )}
          </div>
        )}

        {!myAmritaRestoreError && aumsError && (
          <div className="mb-5 flex items-start gap-2 rounded-xl border border-rose-300/50 bg-rose-500/10 p-4 text-sm text-rose-600 dark:text-rose-400" role="alert">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>{aumsError}</span>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => chooseProvider('aums')}
            className="group flex min-h-[44px] flex-col items-start rounded-xl border border-border bg-surface-overlay p-6 text-left shadow-sm transition hover:border-brand-400 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:ring-offset-2"
          >
            <div className="flex w-full items-center justify-between gap-3">
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-brand-500/10 text-brand-500">
                <GraduationCap className="h-6 w-6" aria-hidden />
              </span>
              <ArrowRight className="h-5 w-5 text-ink-faint transition-transform group-hover:translate-x-0.5 group-hover:text-brand-500" aria-hidden />
            </div>
            <span className="mt-4 font-display text-xl font-bold text-ink">AUMS</span>
            <span className="mt-1 text-xs font-medium uppercase tracking-wide text-ink-faint">AUMS portal</span>
            <span className="mt-2 text-sm text-ink-soft">
              Sign in with your AUMS username and password to view attendance, GPA, marks and your academic calendar.
            </span>
          </button>

          <button
            type="button"
            onClick={() => chooseProvider('myamrita')}
            className="group flex min-h-[44px] flex-col items-start rounded-xl border border-border bg-surface-overlay p-6 text-left shadow-sm transition hover:border-brand-400 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:ring-offset-2"
          >
            <div className="flex w-full items-center justify-between gap-3">
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400">
                <Cloud className="h-6 w-6" aria-hidden />
              </span>
              <ArrowRight className="h-5 w-5 text-ink-faint transition-transform group-hover:translate-x-0.5 group-hover:text-brand-500" aria-hidden />
            </div>
            <span className="mt-4 font-display text-xl font-bold text-ink">MyAmrita</span>
            <span className="mt-1 text-xs font-medium uppercase tracking-wide text-ink-faint">Microsoft 365 sign-in</span>
            <span className="mt-2 text-sm text-ink-soft">
              Connect with your university Microsoft account to view attendance, academic profile and recorded absences.
            </span>
          </button>
        </div>

        <p className="mt-6 text-center text-xs text-ink-faint">
          You can switch providers or connect another account later in Settings.
        </p>
      </div>
    </div>
  );
}
