import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Role } from '@vitaledger/shared';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { bootstrapSession } from '@/api/client';
import { RequireAuth, RequireRole } from '@/components/auth/Guards';
import { AppShell } from '@/components/layout/AppShell';
import { PublicLayout } from '@/components/layout/PublicLayout';
import { Skeleton, Toaster, TooltipProvider } from '@/components/ui';
import { applyThemeToDocument, usePreferencesStore } from '@/stores/theme.store';

// Lazy-loaded pages per portal & public route
const LandingPage = React.lazy(() =>
  import('@/pages/public/LandingPage').then((m) => ({ default: m.LandingPage })),
);
const HowBlockchainProtectsPage = React.lazy(() =>
  import('@/pages/public/HowBlockchainProtectsPage').then((m) => ({
    default: m.HowBlockchainProtectsPage,
  })),
);
const PublicVerifyPage = React.lazy(() =>
  import('@/pages/public/PublicVerifyPage').then((m) => ({ default: m.PublicVerifyPage })),
);
const PublicEmergencyCardPage = React.lazy(() =>
  import('@/pages/public/PublicEmergencyAndLegalPages').then((m) => ({
    default: m.PublicEmergencyCardPage,
  })),
);
const PrivacyPolicyPage = React.lazy(() =>
  import('@/pages/public/PublicEmergencyAndLegalPages').then((m) => ({
    default: m.PrivacyPolicyPage,
  })),
);
const TermsPage = React.lazy(() =>
  import('@/pages/public/PublicEmergencyAndLegalPages').then((m) => ({ default: m.TermsPage })),
);
const ForbiddenPage = React.lazy(() =>
  import('@/pages/public/PublicEmergencyAndLegalPages').then((m) => ({ default: m.ForbiddenPage })),
);
const NotFoundPage = React.lazy(() =>
  import('@/pages/public/PublicEmergencyAndLegalPages').then((m) => ({ default: m.NotFoundPage })),
);

const LoginPage = React.lazy(() =>
  import('@/pages/auth/LoginPage').then((m) => ({ default: m.LoginPage })),
);
const RegisterPage = React.lazy(() =>
  import('@/pages/auth/RegisterPage').then((m) => ({ default: m.RegisterPage })),
);
const VerifyEmailPage = React.lazy(() =>
  import('@/pages/auth/VerifyAndResetPages').then((m) => ({ default: m.VerifyEmailPage })),
);
const ForgotPasswordPage = React.lazy(() =>
  import('@/pages/auth/VerifyAndResetPages').then((m) => ({ default: m.ForgotPasswordPage })),
);
const ResetPasswordPage = React.lazy(() =>
  import('@/pages/auth/VerifyAndResetPages').then((m) => ({ default: m.ResetPasswordPage })),
);
const MfaSetupPage = React.lazy(() =>
  import('@/pages/auth/MfaAndInvitePages').then((m) => ({ default: m.MfaSetupPage })),
);
const AcceptInvitePage = React.lazy(() =>
  import('@/pages/auth/MfaAndInvitePages').then((m) => ({ default: m.AcceptInvitePage })),
);

const ComponentGalleryPage = React.lazy(() =>
  import('@/pages/dev/ComponentGalleryPage').then((m) => ({ default: m.ComponentGalleryPage })),
);
const ExplorerTxPage = React.lazy(() =>
  import('@/pages/portal/PortalOverviewPage').then((m) => ({ default: m.ExplorerTxPage })),
);

// Patient Portal pages (Prompt 05)
const PatientDashboardPage = React.lazy(() =>
  import('@/pages/patient/PatientDashboardPage').then((m) => ({ default: m.PatientDashboardPage })),
);
const PatientTimelinePage = React.lazy(() =>
  import('@/pages/patient/PatientTimelinePage').then((m) => ({ default: m.PatientTimelinePage })),
);
const PatientRecordsPage = React.lazy(() =>
  import('@/pages/patient/PatientRecordsPage').then((m) => ({ default: m.PatientRecordsPage })),
);
const PatientRecordDetailPage = React.lazy(() =>
  import('@/pages/patient/PatientRecordDetailPage').then((m) => ({
    default: m.PatientRecordDetailPage,
  })),
);
const PatientConsentPage = React.lazy(() =>
  import('@/pages/patient/PatientConsentPage').then((m) => ({ default: m.PatientConsentPage })),
);
const PatientAccessLogPage = React.lazy(() =>
  import('@/pages/patient/PatientAccessLogPage').then((m) => ({ default: m.PatientAccessLogPage })),
);
const PatientAppointmentsPage = React.lazy(() =>
  import('@/pages/patient/PatientAppointmentsPage').then((m) => ({
    default: m.PatientAppointmentsPage,
  })),
);
const PatientMedicationsPage = React.lazy(() =>
  import('@/pages/patient/PatientMedicationsPage').then((m) => ({
    default: m.PatientMedicationsPage,
  })),
);
const PatientLabResultsPage = React.lazy(() =>
  import('@/pages/patient/PatientLabResultsPage').then((m) => ({
    default: m.PatientLabResultsPage,
  })),
);
const PatientImmunizationsPage = React.lazy(() =>
  import('@/pages/patient/PatientImmunizationsPage').then((m) => ({
    default: m.PatientImmunizationsPage,
  })),
);
const PatientDocumentsPage = React.lazy(() =>
  import('@/pages/patient/PatientDocumentsPage').then((m) => ({
    default: m.PatientDocumentsPage,
  })),
);
const PatientFamilyPage = React.lazy(() =>
  import('@/pages/patient/PatientFamilyPage').then((m) => ({ default: m.PatientFamilyPage })),
);
const PatientEmergencyCardPage = React.lazy(() =>
  import('@/pages/patient/PatientEmergencyCardPage').then((m) => ({
    default: m.PatientEmergencyCardPage,
  })),
);
const PatientSharePage = React.lazy(() =>
  import('@/pages/patient/PatientSharePage').then((m) => ({ default: m.PatientSharePage })),
);
const PatientNotificationsPage = React.lazy(() =>
  import('@/pages/patient/PatientNotificationsPage').then((m) => ({
    default: m.PatientNotificationsPage,
  })),
);
const PatientProfileSecurityPage = React.lazy(() =>
  import('@/pages/patient/PatientProfileSecurityPage').then((m) => ({
    default: m.PatientProfileSecurityPage,
  })),
);
const PatientWalletsPage = React.lazy(() =>
  import('@/pages/patient/PatientWalletsPage').then((m) => ({ default: m.PatientWalletsPage })),
);
const PatientPrivacyPage = React.lazy(() =>
  import('@/pages/patient/PatientPrivacyPage').then((m) => ({ default: m.PatientPrivacyPage })),
);

// Clinical Portal pages (Prompt 06: DOCTOR, NURSE, FRONT_DESK, LAB_SCIENTIST, PHARMACIST)
const ClinicianDashboardPage = React.lazy(() =>
  import('@/pages/clinician/ClinicianDashboardPage').then((m) => ({
    default: m.ClinicianDashboardPage,
  })),
);
const ClinicianPatientSearchPage = React.lazy(() =>
  import('@/pages/clinician/ClinicianPatientSearchPage').then((m) => ({
    default: m.ClinicianPatientSearchPage,
  })),
);
const ClinicianPatientChartPage = React.lazy(() =>
  import('@/pages/clinician/ClinicianPatientChartPage').then((m) => ({
    default: m.ClinicianPatientChartPage,
  })),
);
const ClinicianEncounterPage = React.lazy(() =>
  import('@/pages/clinician/ClinicianEncounterPage').then((m) => ({
    default: m.ClinicianEncounterPage,
  })),
);
const ClinicianPrescriptionPage = React.lazy(() =>
  import('@/pages/clinician/ClinicianPrescriptionPage').then((m) => ({
    default: m.ClinicianPrescriptionPage,
  })),
);
const ClinicianOrdersPage = React.lazy(() =>
  import('@/pages/clinician/ClinicianOrdersPage').then((m) => ({
    default: m.ClinicianOrdersPage,
  })),
);
const ClinicianReferralsPage = React.lazy(() =>
  import('@/pages/clinician/ClinicianReferralsPage').then((m) => ({
    default: m.ClinicianReferralsPage,
  })),
);
const ClinicianCertificatesPage = React.lazy(() =>
  import('@/pages/clinician/ClinicianCertificatesPage').then((m) => ({
    default: m.ClinicianCertificatesPage,
  })),
);
const ClinicianSchedulePage = React.lazy(() =>
  import('@/pages/clinician/ClinicianSchedulePage').then((m) => ({
    default: m.ClinicianSchedulePage,
  })),
);
const StaffSecurityPage = React.lazy(() =>
  import('@/pages/clinician/StaffSecurityPage').then((m) => ({ default: m.StaffSecurityPage })),
);
const NurseTriagePage = React.lazy(() =>
  import('@/pages/nurse/NurseTriagePage').then((m) => ({ default: m.NurseTriagePage })),
);
const FrontDeskPortalPage = React.lazy(() =>
  import('@/pages/front-desk/FrontDeskPortalPage').then((m) => ({ default: m.FrontDeskPortalPage })),
);
const LabPortalPage = React.lazy(() =>
  import('@/pages/lab/LabPortalPage').then((m) => ({ default: m.LabPortalPage })),
);
const PharmacyPortalPage = React.lazy(() =>
  import('@/pages/pharmacy/PharmacyPortalPage').then((m) => ({ default: m.PharmacyPortalPage })),
);

// Admin, Auditor, Super Admin & Blockchain Explorer (Prompt 07)
const FacilityAdminPortalPage = React.lazy(() =>
  import('@/pages/admin/FacilityAdminPortalPage').then((m) => ({
    default: m.FacilityAdminPortalPage,
  })),
);
const SuperAdminPortalPage = React.lazy(() =>
  import('@/pages/admin/SuperAdminPortalPage').then((m) => ({ default: m.SuperAdminPortalPage })),
);
const AuditorPortalPage = React.lazy(() =>
  import('@/pages/auditor/AuditorPortalPage').then((m) => ({ default: m.AuditorPortalPage })),
);
const BlockchainExplorerPage = React.lazy(() =>
  import('@/pages/explorer/BlockchainExplorerPage').then((m) => ({
    default: m.BlockchainExplorerPage,
  })),
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

function PageFallback() {
  return (
    <div className="mx-auto max-w-4xl space-y-4 p-6">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

function ThemeWatcher() {
  const theme = usePreferencesStore((s) => s.theme);

  React.useEffect(() => {
    applyThemeToDocument(theme);
    if (theme !== 'system' || typeof window === 'undefined') return;
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => {
      applyThemeToDocument('system');
    };
    mql.addEventListener('change', handler);
    return () => {
      mql.removeEventListener('change', handler);
    };
  }, [theme]);

  return null;
}

function SessionBootstrapper() {
  React.useEffect(() => {
    void bootstrapSession();
  }, []);

  return null;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ThemeWatcher />
        <SessionBootstrapper />
        <BrowserRouter>
          <React.Suspense fallback={<PageFallback />}>
            <Routes>
              {/* Public Layout */}
              <Route element={<PublicLayout />}>
                <Route path="/" element={<LandingPage />} />
                <Route path="/how-it-works" element={<HowBlockchainProtectsPage />} />
                <Route path="/verify" element={<PublicVerifyPage />} />
                <Route path="/verify/:code" element={<PublicVerifyPage />} />
                <Route path="/emergency/:token" element={<PublicEmergencyCardPage />} />
                <Route path="/legal/privacy" element={<PrivacyPolicyPage />} />
                <Route path="/legal/terms" element={<TermsPage />} />
                <Route path="/dev/components" element={<ComponentGalleryPage />} />

                {/* Auth Public Routes */}
                <Route path="/login" element={<LoginPage />} />
                <Route path="/register" element={<RegisterPage />} />
                <Route path="/verify-email" element={<VerifyEmailPage />} />
                <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                <Route path="/reset-password" element={<ResetPasswordPage />} />
                <Route path="/accept-invite" element={<AcceptInvitePage />} />

                <Route path="/403" element={<ForbiddenPage />} />
                <Route path="/404" element={<NotFoundPage />} />
              </Route>

              {/* Authenticated Portal Shell */}
              <Route
                element={
                  <RequireAuth>
                    <AppShell />
                  </RequireAuth>
                }
              >
                <Route path="/mfa-setup" element={<MfaSetupPage />} />
                <Route path="/portal/wallets" element={<PatientWalletsPage />} />
                <Route path="/portal/explorer/tx/:txHash" element={<ExplorerTxPage />} />

                <Route
                  path="/portal/patient"
                  element={
                    <RequireRole roles={[Role.PATIENT]}>
                      <PatientDashboardPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/patient/timeline"
                  element={
                    <RequireRole roles={[Role.PATIENT]}>
                      <PatientTimelinePage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/patient/records"
                  element={
                    <RequireRole roles={[Role.PATIENT]}>
                      <PatientRecordsPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/patient/records/:recordId"
                  element={
                    <RequireRole roles={[Role.PATIENT]}>
                      <PatientRecordDetailPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/patient/consents"
                  element={
                    <RequireRole roles={[Role.PATIENT]}>
                      <PatientConsentPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/patient/access-log"
                  element={
                    <RequireRole roles={[Role.PATIENT]}>
                      <PatientAccessLogPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/patient/appointments"
                  element={
                    <RequireRole roles={[Role.PATIENT]}>
                      <PatientAppointmentsPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/patient/medications"
                  element={
                    <RequireRole roles={[Role.PATIENT]}>
                      <PatientMedicationsPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/patient/labs"
                  element={
                    <RequireRole roles={[Role.PATIENT]}>
                      <PatientLabResultsPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/patient/immunizations"
                  element={
                    <RequireRole roles={[Role.PATIENT]}>
                      <PatientImmunizationsPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/patient/documents"
                  element={
                    <RequireRole roles={[Role.PATIENT]}>
                      <PatientDocumentsPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/patient/family"
                  element={
                    <RequireRole roles={[Role.PATIENT]}>
                      <PatientFamilyPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/patient/emergency"
                  element={
                    <RequireRole roles={[Role.PATIENT]}>
                      <PatientEmergencyCardPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/patient/share"
                  element={
                    <RequireRole roles={[Role.PATIENT]}>
                      <PatientSharePage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/patient/notifications"
                  element={
                    <RequireRole roles={[Role.PATIENT]}>
                      <PatientNotificationsPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/patient/security"
                  element={
                    <RequireRole roles={[Role.PATIENT]}>
                      <PatientProfileSecurityPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/patient/security/wallets"
                  element={
                    <RequireRole roles={[Role.PATIENT]}>
                      <PatientWalletsPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/patient/privacy"
                  element={
                    <RequireRole roles={[Role.PATIENT]}>
                      <PatientPrivacyPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/clinician"
                  element={
                    <RequireRole roles={[Role.DOCTOR, Role.NURSE]}>
                      <ClinicianDashboardPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/clinician/patients"
                  element={
                    <RequireRole roles={[Role.DOCTOR, Role.NURSE]}>
                      <ClinicianPatientSearchPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/clinician/patients/:patientId"
                  element={
                    <RequireRole roles={[Role.DOCTOR, Role.NURSE]}>
                      <ClinicianPatientChartPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/clinician/encounters"
                  element={
                    <RequireRole roles={[Role.DOCTOR, Role.NURSE]}>
                      <ClinicianEncounterPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/clinician/prescriptions"
                  element={
                    <RequireRole roles={[Role.DOCTOR]}>
                      <ClinicianPrescriptionPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/clinician/orders"
                  element={
                    <RequireRole roles={[Role.DOCTOR, Role.NURSE]}>
                      <ClinicianOrdersPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/clinician/referrals"
                  element={
                    <RequireRole roles={[Role.DOCTOR]}>
                      <ClinicianReferralsPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/clinician/certificates"
                  element={
                    <RequireRole roles={[Role.DOCTOR]}>
                      <ClinicianCertificatesPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/clinician/schedule"
                  element={
                    <RequireRole roles={[Role.DOCTOR, Role.NURSE]}>
                      <ClinicianSchedulePage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/clinician/security"
                  element={
                    <RequireRole
                      roles={[
                        Role.DOCTOR,
                        Role.NURSE,
                        Role.FRONT_DESK,
                        Role.LAB_SCIENTIST,
                        Role.PHARMACIST,
                      ]}
                    >
                      <StaffSecurityPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/nurse/*"
                  element={
                    <RequireRole roles={[Role.NURSE, Role.DOCTOR]}>
                      <NurseTriagePage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/front-desk/*"
                  element={
                    <RequireRole roles={[Role.FRONT_DESK, Role.NURSE]}>
                      <FrontDeskPortalPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/lab/*"
                  element={
                    <RequireRole roles={[Role.LAB_SCIENTIST]}>
                      <LabPortalPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/pharmacy/*"
                  element={
                    <RequireRole roles={[Role.PHARMACIST]}>
                      <PharmacyPortalPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/admin/*"
                  element={
                    <RequireRole roles={[Role.FACILITY_ADMIN, Role.SUPER_ADMIN]}>
                      <FacilityAdminPortalPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/super-admin/*"
                  element={
                    <RequireRole roles={[Role.SUPER_ADMIN]}>
                      <SuperAdminPortalPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/auditor/*"
                  element={
                    <RequireRole roles={[Role.AUDITOR]}>
                      <AuditorPortalPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/explorer/*"
                  element={
                    <RequireRole
                      roles={[
                        Role.AUDITOR,
                        Role.SUPER_ADMIN,
                        Role.FACILITY_ADMIN,
                        Role.DOCTOR,
                        Role.NURSE,
                        Role.FRONT_DESK,
                        Role.LAB_SCIENTIST,
                        Role.PHARMACIST,
                      ]}
                    >
                      <BlockchainExplorerPage />
                    </RequireRole>
                  }
                />
                <Route
                  path="/portal/explorer/*"
                  element={
                    <RequireRole
                      roles={[
                        Role.AUDITOR,
                        Role.SUPER_ADMIN,
                        Role.FACILITY_ADMIN,
                        Role.DOCTOR,
                        Role.NURSE,
                        Role.FRONT_DESK,
                        Role.LAB_SCIENTIST,
                        Role.PHARMACIST,
                      ]}
                    >
                      <BlockchainExplorerPage />
                    </RequireRole>
                  }
                />
              </Route>

              <Route path="*" element={<Navigate to="/404" replace />} />
            </Routes>
          </React.Suspense>
        </BrowserRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

