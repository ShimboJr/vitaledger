import type * as React from 'react';
import { Role } from '@vitaledger/shared';
import {
  Activity,
  Bell,
  Blocks,
  Building2,
  Calendar,
  Clock,
  FileText,
  FlaskConical,
  FolderOpen,
  HeartPulse,
  KeyRound,
  LayoutDashboard,
  Lock,
  Pill,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
  Syringe,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';

export interface NavItem {
  id: string;
  labelKey: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
}

/**
 * Single source of truth mapping Role -> Portal navigation items.
 * Separation of duties: FACILITY_ADMIN, AUDITOR and SUPER_ADMIN never have clinical-content links.
 */
export const ROLE_NAVIGATION: Record<Role, NavItem[]> = {
  [Role.PATIENT]: [
    { id: 'overview', labelKey: 'nav.overview', to: '/portal/patient', icon: LayoutDashboard },
    { id: 'timeline', labelKey: 'Health Timeline', to: '/portal/patient/timeline', icon: Clock },
    { id: 'records', labelKey: 'nav.records', to: '/portal/patient/records', icon: FileText },
    { id: 'consents', labelKey: 'nav.consents', to: '/portal/patient/consents', icon: ShieldCheck },
    { id: 'accessLog', labelKey: 'nav.accessLog', to: '/portal/patient/access-log', icon: Activity },
    { id: 'appointments', labelKey: 'nav.appointments', to: '/portal/patient/appointments', icon: Calendar },
    { id: 'medications', labelKey: 'Medications', to: '/portal/patient/medications', icon: Pill },
    { id: 'labResults', labelKey: 'Lab Results', to: '/portal/patient/labs', icon: FlaskConical },
    { id: 'immunizations', labelKey: 'Immunizations', to: '/portal/patient/immunizations', icon: Syringe },
    { id: 'documents', labelKey: 'Documents', to: '/portal/patient/documents', icon: FolderOpen },
    { id: 'family', labelKey: 'Family & Dependents', to: '/portal/patient/family', icon: UserCheck },
    { id: 'emergency', labelKey: 'Emergency Card', to: '/portal/patient/emergency', icon: HeartPulse },
    { id: 'share', labelKey: 'Share Links', to: '/portal/patient/share', icon: Share2 },
    { id: 'notifications', labelKey: 'Notifications', to: '/portal/patient/notifications', icon: Bell },
    { id: 'security', labelKey: 'Profile & Security', to: '/portal/patient/security', icon: KeyRound },
    { id: 'wallets', labelKey: 'nav.wallets', to: '/portal/patient/security/wallets', icon: Wallet },
    { id: 'privacy', labelKey: 'Privacy & Data', to: '/portal/patient/privacy', icon: Lock },
  ],
  [Role.DOCTOR]: [
    { id: 'overview', labelKey: 'nav.overview', to: '/portal/clinician', icon: LayoutDashboard },
    { id: 'patients', labelKey: 'nav.patients', to: '/portal/clinician/patients', icon: Users },
    { id: 'encounters', labelKey: 'nav.encounters', to: '/portal/clinician/encounters', icon: Stethoscope },
    { id: 'prescriptions', labelKey: 'Prescriptions', to: '/portal/clinician/prescriptions', icon: Pill },
    { id: 'orders', labelKey: 'Orders & Results', to: '/portal/clinician/orders', icon: FlaskConical },
    { id: 'referrals', labelKey: 'Referrals', to: '/portal/clinician/referrals', icon: Share2 },
    { id: 'certificates', labelKey: 'Certificates', to: '/portal/clinician/certificates', icon: FileText },
    { id: 'schedule', labelKey: 'Schedule', to: '/portal/clinician/schedule', icon: Calendar },
    { id: 'explorer', labelKey: 'nav.explorer', to: '/explorer', icon: Blocks },
    { id: 'security', labelKey: 'nav.security', to: '/portal/clinician/security', icon: KeyRound },
    { id: 'wallets', labelKey: 'nav.wallets', to: '/portal/wallets', icon: Wallet },
  ],
  [Role.NURSE]: [
    { id: 'overview', labelKey: 'Triage & Vitals', to: '/portal/nurse', icon: HeartPulse },
    { id: 'patients', labelKey: 'Patient Lookup', to: '/portal/clinician/patients', icon: Users },
    { id: 'explorer', labelKey: 'nav.explorer', to: '/explorer', icon: Blocks },
    { id: 'security', labelKey: 'nav.security', to: '/portal/clinician/security', icon: KeyRound },
    { id: 'wallets', labelKey: 'nav.wallets', to: '/portal/wallets', icon: Wallet },
  ],
  [Role.FRONT_DESK]: [
    { id: 'overview', labelKey: 'Front Desk', to: '/portal/front-desk', icon: LayoutDashboard },
    { id: 'explorer', labelKey: 'nav.explorer', to: '/explorer', icon: Blocks },
    { id: 'security', labelKey: 'nav.security', to: '/portal/clinician/security', icon: KeyRound },
  ],
  [Role.LAB_SCIENTIST]: [
    { id: 'overview', labelKey: 'Lab Worklist', to: '/portal/lab', icon: FlaskConical },
    { id: 'explorer', labelKey: 'nav.explorer', to: '/explorer', icon: Blocks },
    { id: 'security', labelKey: 'nav.security', to: '/portal/clinician/security', icon: KeyRound },
    { id: 'wallets', labelKey: 'nav.wallets', to: '/portal/wallets', icon: Wallet },
  ],
  [Role.PHARMACIST]: [
    { id: 'overview', labelKey: 'Pharmacy Queue', to: '/portal/pharmacy', icon: Pill },
    { id: 'explorer', labelKey: 'nav.explorer', to: '/explorer', icon: Blocks },
    { id: 'security', labelKey: 'nav.security', to: '/portal/clinician/security', icon: KeyRound },
    { id: 'wallets', labelKey: 'nav.wallets', to: '/portal/wallets', icon: Wallet },
  ],
  [Role.FACILITY_ADMIN]: [
    { id: 'overview', labelKey: 'Facility Admin', to: '/portal/admin', icon: Building2 },
    { id: 'explorer', labelKey: 'nav.explorer', to: '/explorer', icon: Blocks },
    { id: 'security', labelKey: 'nav.security', to: '/mfa-setup', icon: KeyRound },
  ],
  [Role.AUDITOR]: [
    { id: 'overview', labelKey: 'Compliance & Audit', to: '/portal/auditor', icon: ShieldCheck },
    { id: 'explorer', labelKey: 'nav.explorer', to: '/explorer', icon: Blocks },
    { id: 'security', labelKey: 'nav.security', to: '/mfa-setup', icon: KeyRound },
  ],
  [Role.SUPER_ADMIN]: [
    { id: 'overview', labelKey: 'Platform Control', to: '/portal/super-admin', icon: ShieldAlert },
    { id: 'facilityAdmin', labelKey: 'Facility Ops', to: '/portal/admin', icon: Building2 },
    { id: 'explorer', labelKey: 'nav.explorer', to: '/explorer', icon: Blocks },
    { id: 'security', labelKey: 'nav.security', to: '/mfa-setup', icon: KeyRound },
  ],
  [Role.INSURER]: [
    { id: 'overview', labelKey: 'nav.overview', to: '/verify', icon: ShieldCheck },
    { id: 'security', labelKey: 'nav.security', to: '/mfa-setup', icon: KeyRound },
  ],
};

export function getDefaultPortalForRole(role: Role): string {
  return ROLE_NAVIGATION[role][0]?.to ?? '/portal/patient';
}

const SHARED_AUTH_PREFIXES = ['/mfa-setup', '/portal/wallets', '/portal/explorer/tx/'];

export function canRoleAccessPath(role: Role, path: string): boolean {
  if (!path.startsWith('/')) return false;
  if (SHARED_AUTH_PREFIXES.some((prefix) => path === prefix || path.startsWith(prefix))) {
    return true;
  }
  const navItems = ROLE_NAVIGATION[role];
  return navItems.some((item) => path === item.to || path.startsWith(`${item.to}/`));
}

