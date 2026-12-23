import { ArrowLeftRight, Cloud, GraduationCap } from 'lucide-react';
import { Card } from './ui/Card';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import type { ProviderId } from '../lib/myAmritaApi';

interface ProviderSwitcherCardProps {
  active: ProviderId;
  aumsConnected: boolean;
  myAmritaStatus: 'connected' | 'reconnect' | 'disconnected';
  onSwitchToAums: () => void;
  onSwitchToMyAmrita: () => void;
}

export function ProviderSwitcherCard({
  active,
  aumsConnected,
  myAmritaStatus,
  onSwitchToAums,
  onSwitchToMyAmrita,
}: ProviderSwitcherCardProps) {
  const isActiveAums = active === 'aums' && aumsConnected;
  const isActiveMyAmrita = active === 'myamrita' && myAmritaStatus !== 'disconnected';

  return (
    <Card className="mx-auto max-w-2xl">
      <h3 className="flex items-center gap-2 font-display text-lg font-bold text-ink">
        <ArrowLeftRight className="h-5 w-5 text-brand-500" aria-hidden /> Academic providers
      </h3>
      <p className="mt-1 text-sm text-ink-faint">
        Switch between connected providers, or connect another account. Each connection stays separate.
      </p>
      <div className="mt-4 space-y-3">
        <div className="flex flex-col gap-3 rounded-xl border border-border p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand-500/10 text-brand-500">
              <GraduationCap className="h-5 w-5" aria-hidden />
            </span>
            <div>
              <p className="font-semibold text-ink">AUMS</p>
              <p className="text-xs text-ink-faint">Attendance, GPA, marks and calendar</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Badge tone={aumsConnected ? 'success' : 'neutral'}>{aumsConnected ? 'Connected' : 'Not connected'}</Badge>
            {isActiveAums ? (
              <span className="chip bg-brand-500/10 text-brand-600 dark:text-brand-300">Active</span>
            ) : (
              <Button type="button" variant="secondary" className="min-h-[44px]" onClick={onSwitchToAums}>
                {aumsConnected ? 'Switch to AUMS' : 'Connect AUMS'}
              </Button>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-3 rounded-xl border border-border p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400">
              <Cloud className="h-5 w-5" aria-hidden />
            </span>
            <div>
              <p className="font-semibold text-ink">MyAmrita</p>
              <p className="text-xs text-ink-faint">Attendance, academic profile and recorded absences</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Badge tone={myAmritaStatus === 'connected' ? 'success' : myAmritaStatus === 'reconnect' ? 'warning' : 'neutral'}>
              {myAmritaStatus === 'connected' ? 'Connected' : myAmritaStatus === 'reconnect' ? 'Reconnection required' : 'Not connected'}
            </Badge>
            {isActiveMyAmrita ? (
              <span className="chip bg-brand-500/10 text-brand-600 dark:text-brand-300">Active</span>
            ) : (
              <Button type="button" variant="secondary" className="min-h-[44px]" onClick={onSwitchToMyAmrita}>
                {myAmritaStatus === 'disconnected' ? 'Connect MyAmrita' : 'Switch to MyAmrita'}
              </Button>
            )}
          </div>
        </div>
      </div>
      {aumsConnected && myAmritaStatus !== 'disconnected' && (
        <p className="mt-3 text-xs text-ink-faint">Both connections are saved separately and can be used without signing in again.</p>
      )}
    </Card>
  );
}
