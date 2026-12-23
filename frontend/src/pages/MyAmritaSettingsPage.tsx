import { useState } from 'react';
import { AlertTriangle, Monitor, Moon, RefreshCw, Settings as SettingsIcon, Sun, Unplug } from 'lucide-react';
import { Card } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { ProviderSwitcherCard } from '../components/ProviderSwitcherCard';
import { MyAmritaConnect } from '../components/MyAmritaConnect';
import { useTheme, type ThemeMode } from '../hooks/useTheme';
import type { MyAmritaConnectionData } from '../lib/myAmritaApi';

interface MyAmritaSettingsPageProps {
  data: MyAmritaConnectionData;
  busy: boolean;
  hasAumsSession: boolean;
  onRefresh: () => void;
  onDisconnect: () => void;
  onSwitchToAums: () => void;
  onReconnectComplete: (data: MyAmritaConnectionData, token: string, remember?: boolean) => void;
}

function formatUpdated(value: string | null | undefined): string {
  if (!value) return 'Not yet refreshed';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not yet refreshed' : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function MyAmritaSettingsPage({
  data,
  busy,
  hasAumsSession,
  onRefresh,
  onDisconnect,
  onSwitchToAums,
  onReconnectComplete,
}: MyAmritaSettingsPageProps) {
  const { mode, setTheme } = useTheme();
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);

  const options: { key: ThemeMode; label: string; icon: React.ElementType; desc: string }[] = [
    { key: 'light', label: 'Light', icon: Sun, desc: 'Bright and clean' },
    { key: 'dark', label: 'Dark', icon: Moon, desc: 'Easy on the eyes' },
    { key: 'system', label: 'System', icon: Monitor, desc: 'Follow your device' },
  ];

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Card>
        <h2 className="flex items-center gap-2 font-display text-xl font-bold text-ink">
          <SettingsIcon className="h-6 w-6 text-brand-500" aria-hidden /> Settings
        </h2>
        <p className="mt-1 text-sm text-ink-faint">Appearance, providers and your MyAmrita connection</p>
      </Card>

      <Card>
        <h3 className="mb-4 font-display text-lg font-bold text-ink">Theme</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          {options.map((option) => {
            const Icon = option.icon;
            const isActive = mode === option.key;
            return (
              <button
                key={option.key}
                type="button"
                onClick={() => setTheme(option.key)}
                className={`min-h-[44px] rounded-xl border p-4 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:ring-offset-2 ${isActive ? 'border-brand-400 bg-brand-500/10 ring-2 ring-brand-400/30' : 'border-border hover:border-brand-300'}`}
                aria-pressed={isActive}
              >
                <Icon className={`h-5 w-5 ${isActive ? 'text-brand-500' : 'text-ink-soft'}`} aria-hidden />
                <p className="mt-2 font-semibold text-ink">{option.label}</p>
                <p className="text-xs text-ink-faint">{option.desc}</p>
              </button>
            );
          })}
        </div>
      </Card>

      <ProviderSwitcherCard
        active="myamrita"
        aumsConnected={hasAumsSession}
        myAmritaStatus={data.needsReconnect ? 'reconnect' : 'connected'}
        onSwitchToAums={onSwitchToAums}
        onSwitchToMyAmrita={() => {}}
      />

      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="font-display text-lg font-bold text-ink">MyAmrita connection</h3>
            <p className="mt-1 text-sm text-ink-faint">
              Your connection is restored automatically when you return. Your Microsoft password is never stored.
            </p>
          </div>
          <Badge tone={data.needsReconnect ? 'warning' : 'success'}>
            {data.needsReconnect ? 'Reconnection required' : 'Connected'}
          </Badge>
        </div>

        <div className="grid gap-2 rounded-xl border border-border p-4 text-sm sm:grid-cols-2">
          <p className="text-ink-soft"><span className="font-semibold text-ink">Student:</span> {data.profile?.name || '—'}</p>
          <p className="text-ink-soft"><span className="font-semibold text-ink">Roll number:</span> {data.profile?.rollNumber || '—'}</p>
          <p className="text-ink-soft sm:col-span-2"><span className="font-semibold text-ink">Last successful refresh:</span> {formatUpdated(data.lastSuccessfulRefresh)}</p>
        </div>

        {data.needsReconnect && !reconnecting && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-300/60 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200" role="status">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>Your university session expired. Reconnect to refresh your saved reports.</span>
          </div>
        )}

        {reconnecting ? (
          <div className="rounded-xl border border-border p-4">
            <h4 className="font-display font-bold text-ink">Reconnect MyAmrita</h4>
            <p className="mb-4 mt-1 text-sm text-ink-faint">Sign in again to refresh your saved reports.</p>
            <MyAmritaConnect
              embedded
              mode="reconnect"
              initialRemember={data.remember !== false}
              onComplete={(nextData, token, remember) => {
                setReconnecting(false);
                onReconnectComplete(nextData, token, remember);
              }}
              onCancel={() => setReconnecting(false)}
            />
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {data.needsReconnect ? (
              <Button type="button" className="min-h-[44px]" onClick={() => setReconnecting(true)}>
                Reconnect
              </Button>
            ) : (
              <Button type="button" variant="secondary" className="min-h-[44px]" onClick={onRefresh} loading={busy} disabled={busy}>
                {!busy && <RefreshCw className="h-4 w-4" aria-hidden />}
                {busy ? 'Refreshing…' : 'Refresh now'}
              </Button>
            )}
          </div>
        )}

        <div className="border-t border-border pt-4">
          {confirmDisconnect ? (
            <div className="space-y-3" role="group" aria-label="Confirm MyAmrita disconnect">
              <p className="text-sm text-ink-soft">
                Disconnect MyAmrita? This clears the saved connection and synced reports from this browser and the AUMS server.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="danger" className="min-h-[44px]" onClick={onDisconnect}>
                  Disconnect MyAmrita
                </Button>
                <Button type="button" variant="secondary" className="min-h-[44px]" onClick={() => setConfirmDisconnect(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button type="button" variant="secondary" className="min-h-[44px]" onClick={() => setConfirmDisconnect(true)}>
              <Unplug className="h-4 w-4" aria-hidden /> Disconnect MyAmrita
            </Button>
          )}
        </div>
      </Card>
    </div>
  );
}
