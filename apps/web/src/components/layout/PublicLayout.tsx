import * as React from 'react';
import { Menu, Shield } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, Outlet } from 'react-router-dom';
import { Button, Drawer, ThemeToggle } from '@/components/ui';
import { getDefaultPortalForRole } from '@/config/navigation';
import { useAuthStore } from '@/stores/auth.store';
import { LanguageSwitcher, OfflineBanner } from './controls';

export function PublicLayout() {
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const [mobileMenu, setMobileMenu] = React.useState(false);

  const publicLinks = [
    { to: '/how-it-works', label: t('common.howItWorks') },
    { to: '/verify', label: t('common.verify') },
    { to: '/dev/components', label: t('common.components') },
  ];

  return (
    <div className="public-surface flex min-h-screen flex-col bg-bg text-text">
      <a
        href="#public-main"
        className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-50 focus:rounded-control focus:bg-primary focus:px-3 focus:py-2 focus:text-white"
      >
        Skip to content
      </a>
      <OfflineBanner />

      <header className="no-print sticky top-0 z-30 border-b border-border bg-surface/95 backdrop-blur">
        <div className="mx-auto flex h-topbar max-w-6xl items-center justify-between gap-3 px-4">
          <Link to="/" className="flex items-center gap-2 font-semibold text-text">
            <span className="flex h-8 w-8 items-center justify-center rounded-control bg-primary text-white">
              <Shield className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="text-[16px] tracking-tight">VitaLedger</span>
          </Link>

          <nav aria-label="Main navigation" className="hidden items-center gap-5 md:flex">
            {publicLinks.map((l) => (
              <Link
                key={l.to}
                to={l.to}
                className="text-[14px] font-medium text-muted transition-colors hover:text-text"
              >
                {l.label}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-1.5">
            <LanguageSwitcher />
            <ThemeToggle />
            {user ? (
              <Button asChild size="sm" className="hidden sm:inline-flex">
                <Link to={getDefaultPortalForRole(user.role)}>Open Portal</Link>
              </Button>
            ) : (
              <div className="hidden items-center gap-2 sm:flex">
                <Button asChild variant="secondary" size="sm">
                  <Link to="/login">{t('common.signIn')}</Link>
                </Button>
                <Button asChild size="sm">
                  <Link to="/register">{t('common.register')}</Link>
                </Button>
              </div>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden"
              aria-label="Open menu"
              onClick={() => {
                setMobileMenu(true);
              }}
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </header>

      <Drawer open={mobileMenu} onOpenChange={setMobileMenu} title="VitaLedger">
        <nav aria-label="Mobile navigation" className="flex flex-col gap-1.5">
          {publicLinks.map((l) => (
            <Link
              key={l.to}
              to={l.to}
              onClick={() => {
                setMobileMenu(false);
              }}
              className="vl-touch-target rounded-control px-3 py-2 text-[14px] font-medium text-text hover:bg-surface-subtle"
            >
              {l.label}
            </Link>
          ))}
          <hr className="my-2 border-border" />
          <Link
            to="/login"
            onClick={() => {
              setMobileMenu(false);
            }}
            className="vl-touch-target rounded-control px-3 py-2 text-[14px] font-medium text-primary hover:bg-primary-soft"
          >
            {t('common.signIn')}
          </Link>
          <Link
            to="/register"
            onClick={() => {
              setMobileMenu(false);
            }}
            className="vl-touch-target rounded-control bg-primary px-3 py-2 text-center text-[14px] font-medium text-white"
          >
            {t('common.register')}
          </Link>
        </nav>
      </Drawer>

      <main id="public-main" className="flex-1">
        <Outlet />
      </main>

      <footer className="no-print border-t border-border bg-surface py-6 text-[13px] text-muted">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-3 px-4 sm:flex-row sm:items-center">
          <div>
            <p className="font-medium text-text">VitaLedger</p>
            <p className="text-[12px]">{t('disclaimer')}</p>
          </div>
          <nav aria-label="Legal links" className="flex flex-wrap gap-4">
            <Link to="/legal/privacy" className="hover:text-text">
              Privacy & NDPR
            </Link>
            <Link to="/legal/terms" className="hover:text-text">
              Terms & Disclaimer
            </Link>
            <Link to="/verify" className="hover:text-text">
              {t('common.verify')}
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

