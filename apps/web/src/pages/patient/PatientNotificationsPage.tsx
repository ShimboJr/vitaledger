import * as React from 'react';
import { Bell, CheckCheck, ShieldAlert } from 'lucide-react';
import { mapApiError } from '@/api/client';
import {
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotifications,
} from '@/api/hooks';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  Skeleton,
  Switch,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { toast } from '@/stores/toast.store';

const CHANNEL_PREFS_KEY = 'vl_notif_channel_prefs';

interface ChannelPrefs {
  inApp: boolean;
  email: boolean;
  sms: boolean;
  securityAlerts: boolean;
}

function loadChannelPrefs(): ChannelPrefs {
  try {
    const raw = window.localStorage.getItem(CHANNEL_PREFS_KEY);
    if (!raw) return { inApp: true, email: true, sms: false, securityAlerts: true };
    return JSON.parse(raw) as ChannelPrefs;
  } catch {
    return { inApp: true, email: true, sms: false, securityAlerts: true };
  }
}

export function PatientNotificationsPage() {
  const notifQuery = useNotifications();
  const markRead = useMarkNotificationRead();
  const markAllRead = useMarkAllNotificationsRead();

  const [filter, setFilter] = React.useState<'ALL' | 'UNREAD' | 'SECURITY' | 'CLINICAL'>('ALL');
  const [prefs, setPrefs] = React.useState<ChannelPrefs>(loadChannelPrefs);

  const updatePref = (key: keyof ChannelPrefs, val: boolean) => {
    const next = { ...prefs, [key]: val };
    setPrefs(next);
    try {
      window.localStorage.setItem(CHANNEL_PREFS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
    toast({ title: 'Notification preference updated', variant: 'info' });
  };

  if (notifQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-52" />
        <Skeleton className="h-44 w-full" />
      </div>
    );
  }

  if (notifQuery.isError) {
    return (
      <ErrorState
        title="Unable to load notifications"
        description={mapApiError(notifQuery.error).message}
        onRetry={() => {
          void notifQuery.refetch();
        }}
      />
    );
  }

  const items = notifQuery.data ?? [];
  const unreadCount = items.filter((n) => !n.readAt).length;

  const filtered = items.filter((n) => {
    const type = n.type.toUpperCase();
    const isSecurity =
      type.includes('CONSENT') ||
      type.includes('WALLET') ||
      type.includes('BREAK_GLASS') ||
      type.includes('TAMPER') ||
      type.includes('MFA') ||
      type.includes('EMERGENCY');
    if (filter === 'UNREAD') return !n.readAt;
    if (filter === 'SECURITY') return isSecurity;
    if (filter === 'CLINICAL') return !isSecurity;
    return true;
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-text">Notifications</h1>
          <p className="text-[13px] text-muted">
            Realtime alerts for consent requests, clinical updates, break-glass access, and wallet activity.
          </p>
        </div>
        <Button
          size="sm"
          variant="secondary"
          disabled={unreadCount === 0}
          loading={markAllRead.isPending}
          onClick={() => {
            markAllRead.mutate(undefined, {
              onSuccess: () => {
                toast({ title: 'All notifications marked as read', variant: 'success' });
              },
            });
          }}
        >
          <CheckCheck className="h-4 w-4" aria-hidden="true" />
          <span>Mark all read ({unreadCount})</span>
        </Button>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        {/* Notification Feed */}
        <div className="space-y-3 lg:col-span-2">
          <div className="flex flex-wrap gap-2">
            {(['ALL', 'UNREAD', 'SECURITY', 'CLINICAL'] as const).map((f) => (
              <Button
                key={f}
                size="sm"
                variant={filter === f ? 'primary' : 'secondary'}
                onClick={() => {
                  setFilter(f);
                }}
              >
                {f === 'ALL'
                  ? `All (${String(items.length)})`
                  : f === 'UNREAD'
                    ? `Unread (${String(unreadCount)})`
                    : f === 'SECURITY'
                      ? 'Security & Consent'
                      : 'Clinical'}
              </Button>
            ))}
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              title="No notifications in this view"
              description="You are all caught up."
            />
          ) : (
            <div className="space-y-2.5">
              {filtered.map((n) => {
                const isDanger =
                  n.type.includes('BREAK_GLASS') ||
                  n.type.includes('TAMPER') ||
                  n.type.includes('CRITICAL');
                return (
                  <Card
                    key={n.id}
                    className={
                      !n.readAt
                        ? isDanger
                          ? 'border-danger/50 bg-danger-soft/20'
                          : 'border-primary/40 bg-primary-soft/20'
                        : undefined
                    }
                  >
                    <CardContent className="flex flex-wrap items-start justify-between gap-3 pt-4">
                      <div className="flex items-start gap-2.5">
                        {isDanger ? (
                          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
                        ) : (
                          <Bell className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                        )}
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-[14px] font-semibold text-text">{n.title}</p>
                            {!n.readAt ? <Badge variant="primary">New</Badge> : null}
                            <Badge variant="default" className="text-[10px]">
                              {n.type}
                            </Badge>
                          </div>
                          <p className="mt-0.5 text-[13px] text-muted">{n.message}</p>
                          <p className="mt-1 text-[11px] text-muted">{formatLocalDate(n.createdAt)}</p>
                        </div>
                      </div>
                      {!n.readAt ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            markRead.mutate(n.id);
                          }}
                        >
                          Mark read
                        </Button>
                      ) : null}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>

        {/* Channel Preferences */}
        <Card className="self-start">
          <CardHeader>
            <CardTitle className="text-[15px]">Channel Preferences</CardTitle>
            <CardDescription>Choose how VitaLedger delivers alerts.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3.5 text-[13px]">
            <div className="flex items-center justify-between">
              <div>
                <p className="font-medium text-text">In-App Realtime</p>
                <p className="text-[12px] text-muted">Instant Socket.IO toast &amp; feed alerts</p>
              </div>
              <Switch
                checked={prefs.inApp}
                onCheckedChange={(v) => {
                  updatePref('inApp', v);
                }}
                aria-label="In-App notifications"
              />
            </div>
            <div className="flex items-center justify-between">
              <div>
                <p className="font-medium text-text">Email Notifications</p>
                <p className="text-[12px] text-muted">Lab updates, appointments, consent summaries</p>
              </div>
              <Switch
                checked={prefs.email}
                onCheckedChange={(v) => {
                  updatePref('email', v);
                }}
                aria-label="Email notifications"
              />
            </div>
            <div className="flex items-center justify-between">
              <div>
                <p className="font-medium text-text">SMS Alerts</p>
                <p className="text-[12px] text-muted">Appointment reminders and urgent alerts</p>
              </div>
              <Switch
                checked={prefs.sms}
                onCheckedChange={(v) => {
                  updatePref('sms', v);
                }}
                aria-label="SMS notifications"
              />
            </div>
            <div className="flex items-center justify-between border-t border-border pt-3">
              <div>
                <p className="font-medium text-text">Break-Glass &amp; Tamper Alerts</p>
                <p className="text-[12px] text-muted">Always enabled for patient safety</p>
              </div>
              <Switch
                checked={prefs.securityAlerts}
                disabled
                onCheckedChange={() => {}}
                aria-label="Security alerts always on"
              />
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

