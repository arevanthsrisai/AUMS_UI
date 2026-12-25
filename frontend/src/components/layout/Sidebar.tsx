import { motion } from 'framer-motion';
import { LayoutDashboard, CalendarDays, GraduationCap, CalendarRange, Settings, LogOut, FileSpreadsheet, X } from 'lucide-react';
import { cn } from '../../lib/utils';

export type NavKey = 'dashboard' | 'attendance' | 'gpa' | 'marks' | 'calendar' | 'settings';

export interface SidebarProfile {
  name?: string;
  rollNumber?: string;
  photo?: string;
}

interface SidebarProps {
  active: NavKey;
  onNavigate: (key: NavKey) => void;
  onLogout: () => void;
  profile?: SidebarProfile;
  open: boolean;
  onClose: () => void;
  features?: readonly NavKey[];
}

const navItems: { key: NavKey; label: string; icon: React.ElementType }[] = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { key: 'attendance', label: 'Attendance', icon: CalendarDays },
  { key: 'gpa', label: 'GPA', icon: GraduationCap },
  { key: 'marks', label: 'Marks', icon: FileSpreadsheet },
  { key: 'calendar', label: 'Calendar', icon: CalendarRange },
  { key: 'settings', label: 'Settings', icon: Settings },
];

export function Sidebar({ active, onNavigate, onLogout, profile, open, onClose, features }: SidebarProps) {
  return (
    <>
      {/* Mobile overlay */}
      {open && (
        <div className="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm lg:hidden" onClick={onClose} aria-hidden />
      )}

      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex w-56 max-w-[85vw] flex-col overflow-hidden border-r border-border bg-surface-overlay transition-transform duration-300 ease-out',
          open ? 'visible translate-x-0' : 'invisible -translate-x-full lg:visible lg:translate-x-0'
        )}
      >
        {/* Brand */}
        <div className="flex items-center gap-3 px-6 py-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-500 text-base font-bold text-white">A</div>
          <div>
            <p className="font-display text-base font-bold text-ink leading-none">AUMS</p>
            <p className="text-xs text-ink-faint mt-0.5">Academic Suite</p>
          </div>
        </div>

        <button type="button" onClick={onClose} aria-label="Close menu" className="absolute right-1 top-1 grid h-11 w-11 place-items-center rounded-lg text-ink-soft lg:hidden"><X className="h-5 w-5" /></button>
        {/* Nav */}
        <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain px-3 py-2" aria-label="Main navigation">
          {navItems.filter(item => !features || features.includes(item.key)).map((item) => {
            const Icon = item.icon;
            const isActive = active === item.key;
            return (
              <button
                key={item.key}
                onClick={() => onNavigate(item.key)}
                className={cn(
                  'group relative flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-sm font-medium transition-colors touch-manipulation',
                  isActive ? 'text-ink' : 'text-ink-soft hover:text-ink hover:bg-ink/5 dark:hover:bg-white/5'
                )}
                aria-current={isActive ? 'page' : undefined}
              >
                {isActive && (
                  <motion.span
                    layoutId="sidebar-active"
                    className="absolute inset-0 rounded-xl bg-brand-500/10 dark:bg-brand-400/15 ring-1 ring-brand-500/20"
                    transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                  />
                )}
                <Icon className={cn('relative h-5 w-5', isActive && 'text-brand-500')} />
                <span className="relative">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* User */}
        <div className="shrink-0 border-t border-border px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:p-4">
          <div className="flex items-center gap-3 rounded-lg px-2 py-2">
            <div className="shrink-0">
              <div className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full bg-brand-500/10 text-sm font-bold text-brand-500">
                {profile?.photo ? (
                  <img src={profile.photo} alt={profile.name || 'Student'} className="h-full w-full object-cover" />
                ) : (
                  (profile?.name || 'S').charAt(0).toUpperCase()
                )}
              </div>
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-ink">{profile?.name || 'Student'}</p>
              {profile?.rollNumber ? (
                <p className="truncate font-mono text-[11px] text-ink-faint">{profile.rollNumber}</p>
              ) : (
                <p className="text-xs text-ink-faint">Signed in</p>
              )}
            </div>
          </div>
          <button
            onClick={onLogout}
            className="mt-2 flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium text-ink-soft transition hover:bg-rose-500/10 hover:text-rose-500"
          >
            <LogOut className="h-5 w-5" />
            Logout
          </button>
        </div>
      </aside>
    </>
  );
}
