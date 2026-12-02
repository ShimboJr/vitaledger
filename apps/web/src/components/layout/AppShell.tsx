import * as React from 'react';
import {
  Bell,
  Building2,
  ChevronRight,
  KeyRound,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Shield,
  Users,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Role } from '@vitaledger/shared';
import {
  useLogoutMutation,
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotifications,
  useRealtimeNotifications,
} from '@/api/hooks';
import { MfaReauthModal } from '@/components/auth/Guards';
import {
  Avatar,
  Badge,
  Button,
  Dialog,
  DialogContent,
  Drawer,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  ThemeToggle,
} from '@/components/ui';
import { ROLE_NAVIGATION, type NavItem } from '@/config/navigation';
import { cn } from '@/lib/utils';
import { useDelegatedToMe } from '@/api/patient.hooks';
import { useActingProfileStore } from '@/stores/acting-profile.store';
import { useAuthStore } from '@/stores/auth.store';
import { usePreferencesStore } from '@/stores/theme.store';
import { ChainStatusIndicator, LanguageSwitcher, OfflineBanner, UnitToggle } from './controls';

function SidebarLinks({
  items,
  collapsed,
  onNavigate,
}: {
  items: NavItem[];
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <nav aria-label="Portal navigation" className="space-y-1">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.id}
            to={item.to}
            end={item.id === 'overview'}
            onClick={onNavigate}
            title={collapsed ? t(item.labelKey) : undefined}
            className={({ isActive }) =>
              cn(
                'vl-touch-target flex items-center gap-2.5 rounded-control px-2.5 py-2 text-[14px] font-medium transition-colors',
                isActive
                  ? 'bg-primary-soft text-primary'
                  : 'text-muted hover:bg-surface-subtle hover:text-text',
                collapsed && 'justify-center px-0',
              )
            }
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            {!collapsed ? <span className="truncate">{t(item.labelKey)}</span> : null}
          </NavLink>
        );
      })}
    </nav>
  );
}

export function AppShell() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const activeFacilityId = useAuthStore((s) => s.activeFacilityId);
  const setActiveFacilityId = useAuthStore((s) => s.setActiveFacilityId);
  const actingFor = useActingProfileStore((s) => s.actingFor);
  const setActingFor = useActingProfileStore((s) => s.setActingFor);
  const resetToSelf = useActingProfileStore((s) => s.resetToSelf);
  const { data: delegatedProfiles = [] } = useDelegatedToMe();
  const sidebarCollapsed = usePreferencesStore((s) => s.sidebarCollapsed);
  const toggleSidebarCollapsed = usePreferencesStore((s) => s.toggleSidebarCollapsed);

  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [commandOpen, setCommandOpen] = React.useState(false);
  const [commandQuery, setCommandQuery] = React.useState('');

  useRealtimeNotifications();
  const { data: notifications = [] } = useNotifications();
  const markRead = useMarkNotificationRead();
  const markAllRead = useMarkAllNotificationsRead();
  const logout = useLogoutMutation();

  const unreadCount = notifications.filter((n) => !n.readAt).length;
  const navItems = user ? ROLE_NAVIGATION[user.role] : [];

  // Ctrl+K / Cmd+K global command palette shortcut
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const commandActions = React.useMemo(() => {
    const base = navItems.map((item) => ({
      id: item.id,
      label: t(item.labelKey),
      to: item.to,
    }));
    const extras = [
      { id: 'public-verify', label: t('common.verify'), to: '/verify' },
      { id: 'how-blockchain', label: t('common.howItWorks'), to: '/how-it-works' },
      { id: 'dev-components', label: t('common.components'), to: '/dev/components' },
    ];
    const all = [...base, ...extras];
    const q = commandQuery.trim().toLowerCase();
    return q ? all.filter((a) => a.label.toLowerCase().includes(q) || a.to.includes(q)) : all;
  }, [navItems, commandQuery, t]);

  const segments = location.pathname.split('/').filter(Boolean);

  return (
    <div className="min-h-screen bg-bg text-text">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-50 focus:rounded-control focus:bg-primary focus:px-3 focus:py-2 focus:text-white"
      >
        Skip to main content
      </a>
      <OfflineBanner />

      <div className="flex min-h-screen">
        {/* Desktop Sidebar (>= 1024px) */}
        <aside
          className={cn(
            'no-print hidden shrink-0 flex-col border-e border-border bg-surface transition-[width] duration-150 lg:flex',
            sidebarCollapsed ? 'w-sidebar-collapsed' : 'w-sidebar',
          )}
        >
          <div className="flex h-topbar items-center justify-between border-b border-border px-3">
            <Link to="/" className="flex min-w-0 items-center gap-2 font-semibold text-text">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-primary text-white">
                <Shield className="h-4 w-4" aria-hidden="true" />
              </span>
              {!sidebarCollapsed ? <span className="truncate text-[15px]">VitaLedger</span> : null}
            </Link>
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleSidebarCollapsed}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              ) : (
                <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
          </div>
          <div className="flex-1 overflow-y-auto p-2.5">
            <SidebarLinks items={navItems} collapsed={sidebarCollapsed} />
          </div>
          {!sidebarCollapsed && user ? (
            <div className="border-t border-border p-3 text-[12px] text-muted">
              <p className="font-medium text-text">{user.role.replace('_', ' ')}</p>
              <p className="truncate">{user.email}</p>
            </div>
          ) : null}
        </aside>

        {/* Mobile Drawer (< 1024px) */}
        <Drawer open={mobileOpen} onOpenChange={setMobileOpen} title="VitaLedger Navigation">
          <SidebarLinks
            items={navItems}
            collapsed={false}
            onNavigate={() => {
              setMobileOpen(false);
            }}
          />
        </Drawer>

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Topbar (56px) */}
          <header className="no-print sticky top-0 z-30 flex h-topbar items-center justify-between gap-2 border-b border-border bg-surface/95 px-3 backdrop-blur sm:px-4">
            <div className="flex min-w-0 items-center gap-2">
              <Button
                variant="ghost"
                size="icon"
                className="lg:hidden"
                aria-label="Open navigation menu"
                onClick={() => {
                  setMobileOpen(true);
                }}
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </Button>

              <button
                type="button"
                onClick={() => {
                  setCommandOpen(true);
                }}
                aria-label="Open global search (Ctrl+K)"
                className="vl-touch-target flex h-[34px] w-40 items-center justify-between rounded-control border border-border bg-bg px-2.5 text-[13px] text-muted hover:border-primary/50 sm:w-64"
              >
                <span className="flex items-center gap-1.5 truncate">
                  <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{t('common.search')}</span>
                </span>
                <kbd className="hidden rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted sm:inline">
                  Ctrl K
                </kbd>
              </button>
            </div>

            <div className="flex items-center gap-1 sm:gap-1.5">
              <ChainStatusIndicator />

              {user?.role === Role.PATIENT && delegatedProfiles.length > 0 ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant={actingFor ? 'outline' : 'ghost'}
                      size="sm"
                      className="gap-1.5 text-[12px]"
                      aria-label="Switch acting patient profile"
                    >
                      <Users className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="max-w-[110px] truncate">
                        {actingFor ? `For: ${actingFor.label}` : 'My Profile'}
                      </span>
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-60">
                    <DropdownMenuLabel>Switch Profile</DropdownMenuLabel>
                    <DropdownMenuItem onSelect={resetToSelf}>
                      {user.firstName} {user.lastName} (Self)
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    {delegatedProfiles.map((d) => (
                      <DropdownMenuItem
                        key={d.delegateId}
                        onSelect={() => {
                          setActingFor({
                            patientId: d.patientId,
                            healthId: d.healthId,
                            label: d.label,
                            relationship: d.relationship,
                            isSelf: false,
                          });
                        }}
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium">{d.label}</p>
                          <p className="text-[11px] text-muted">
                            {d.relationship} &middot; {d.healthId}
                          </p>
                        </div>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}

              {user?.role === Role.SUPER_ADMIN || user?.facilityId ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="hidden gap-1.5 text-[12px] md:inline-flex"
                      aria-label="Facility scope"
                    >
                      <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{activeFacilityId ? `Facility ${activeFacilityId.slice(0, 6)}` : 'All Facilities'}</span>
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuLabel>Facility Scope</DropdownMenuLabel>
                    {user.role === Role.SUPER_ADMIN ? (
                      <DropdownMenuItem
                        onSelect={() => {
                          setActiveFacilityId(null);
                        }}
                      >
                        Platform-wide (All Facilities)
                      </DropdownMenuItem>
                    ) : null}
                    {user.facilityId ? (
                      <DropdownMenuItem
                        onSelect={() => {
                          setActiveFacilityId(user.facilityId);
                        }}
                      >
                        Assigned Facility ({user.facilityId.slice(0, 8)})
                      </DropdownMenuItem>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}

              <UnitToggle />
              <LanguageSwitcher />
              <ThemeToggle />

              {/* Notifications Bell */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="relative"
                    aria-label={`Notifications (${String(unreadCount)} unread)`}
                  >
                    <Bell className="h-4 w-4" aria-hidden="true" />
                    {unreadCount > 0 ? (
                      <span className="absolute end-1 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold text-white">
                        {unreadCount > 9 ? '9+' : unreadCount}
                      </span>
                    ) : null}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-80">
                  <div className="flex items-center justify-between px-2.5 py-1.5">
                    <span className="text-[12px] font-semibold text-text">Notifications</span>
                    {unreadCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          markAllRead.mutate();
                        }}
                        className="text-[11px] font-medium text-primary hover:underline"
                      >
                        Mark all read
                      </button>
                    ) : null}
                  </div>
                  <DropdownMenuSeparator />
                  {notifications.length === 0 ? (
                    <p className="px-3 py-4 text-center text-[12px] text-muted">
                      No notifications yet
                    </p>
                  ) : (
                    <div className="max-h-72 overflow-y-auto">
                      {notifications.slice(0, 8).map((n) => (
                        <DropdownMenuItem
                          key={n.id}
                          onSelect={() => {
                            if (!n.readAt) markRead.mutate(n.id);
                          }}
                          className="flex flex-col items-start gap-0.5 py-2"
                        >
                          <div className="flex w-full items-center justify-between gap-2">
                            <span className="text-[12px] font-semibold text-text">{n.title}</span>
                            {!n.readAt ? <span className="h-2 w-2 rounded-full bg-primary" /> : null}
                          </div>
                          <span className="line-clamp-2 text-[11px] text-muted">{n.message}</span>
                        </DropdownMenuItem>
                      ))}
                    </div>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>

              {/* User Menu */}
              {user ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label="User menu"
                      className="vl-touch-target inline-flex items-center gap-2 rounded-control px-1.5 py-1 hover:bg-surface-subtle"
                    >
                      <Avatar name={`${user.firstName} ${user.lastName}`} size="sm" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56">
                    <DropdownMenuLabel>
                      {user.firstName} {user.lastName}
                    </DropdownMenuLabel>
                    <div className="px-2.5 pb-1.5">
                      <Badge variant="primary">{user.role}</Badge>
                    </div>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() => {
                        navigate('/mfa-setup');
                      }}
                    >
                      <KeyRound className="h-4 w-4" aria-hidden="true" />
                      <span>{t('nav.security')}</span>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() => {
                        logout.mutate(undefined, {
                          onSettled: () => {
                            navigate('/login', { replace: true, state: null });
                          },
                        });
                      }}
                      className="text-danger focus:text-danger"
                    >
                      <LogOut className="h-4 w-4" aria-hidden="true" />
                      <span>{t('common.signOut')}</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
          </header>

          {/* Breadcrumbs */}
          <div className="no-print border-b border-border bg-bg px-4 py-2 text-[12px] text-muted">
            <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1">
              <Link to="/" className="hover:text-text">
                VitaLedger
              </Link>
              {segments.map((seg, idx) => (
                <React.Fragment key={`${seg}-${String(idx)}`}>
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className={cn('capitalize', idx === segments.length - 1 && 'font-medium text-text')}>
                    {seg.replace(/-/g, ' ')}
                  </span>
                </React.Fragment>
              ))}
            </nav>
          </div>

          {/* Acting-for Proxy / Dependent Banner */}
          {actingFor ? (
            <div
              role="status"
              className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-warning/40 bg-warning-soft px-4 py-2 text-[13px] text-warning"
            >
              <span className="font-medium">
                Acting for <strong>{actingFor.label}</strong> ({actingFor.relationship} &middot;{' '}
                <span className="font-mono">{actingFor.healthId}</span>)
              </span>
              <Button variant="secondary" size="sm" onClick={resetToSelf}>
                Return to my profile
              </Button>
            </div>
          ) : null}

          {/* Page Outlet */}
          <main id="main-content" className="flex-1 p-4 sm:p-6">
            <Outlet />
          </main>
        </div>
      </div>

      {/* Ctrl+K Command Palette */}
      <Dialog open={commandOpen} onOpenChange={setCommandOpen}>
        <DialogContent title="Quick Navigation" description="Jump to any workspace screen or tool (Ctrl+K)">
          <Input
            autoFocus
            value={commandQuery}
            onChange={(e) => {
              setCommandQuery(e.target.value);
            }}
            placeholder="Type a page name..."
            aria-label="Filter navigation destinations"
          />
          <ul className="mt-3 max-h-64 space-y-1 overflow-y-auto">
            {commandActions.map((act) => (
              <li key={act.id}>
                <button
                  type="button"
                  onClick={() => {
                    navigate(act.to);
                    setCommandOpen(false);
                    setCommandQuery('');
                  }}
                  className="flex w-full items-center justify-between rounded-control px-3 py-2 text-start text-[13px] hover:bg-surface-subtle"
                >
                  <span className="font-medium text-text">{act.label}</span>
                  <span className="font-mono text-[11px] text-muted">{act.to}</span>
                </button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>

      <MfaReauthModal />
    </div>
  );
}
