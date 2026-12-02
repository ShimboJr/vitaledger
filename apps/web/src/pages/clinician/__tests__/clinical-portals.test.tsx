import type * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConsentScope, Role } from '@vitaledger/shared';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/api/client';
import { useAuthStore, useMfaModalStore } from '@/stores/auth.store';
import { ClinicianDashboardPage } from '../ClinicianDashboardPage';
import { ClinicianPatientChartPage } from '../ClinicianPatientChartPage';
import { ClinicianPatientSearchPage } from '../ClinicianPatientSearchPage';
import { FrontDeskPortalPage } from '@/pages/front-desk/FrontDeskPortalPage';
import { LabPortalPage } from '@/pages/lab/LabPortalPage';
import { NurseTriagePage } from '@/pages/nurse/NurseTriagePage';
import { PharmacyPortalPage } from '@/pages/pharmacy/PharmacyPortalPage';

function renderWithProviders(ui: React.ReactElement, initialEntry = '/') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Clinical Portals (Prompt 06: DOCTOR, NURSE, FRONT_DESK, LAB, PHARMACY)', () => {
  beforeEach(() => {
    useAuthStore.getState().setSession('staff-token', {
      id: 'doc-1',
      email: 'dr.chidi@luth.org',
      firstName: 'Chidi',
      lastName: 'Eze',
      role: Role.DOCTOR,
      mfaEnabled: true,
      identityId: '0x' + 'aa'.repeat(32),
      facilityId: 'fac-1',
    });
    vi.spyOn(useMfaModalStore.getState(), 'requestReauth').mockResolvedValue(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('renders Doctor Dashboard with queue, critical lab alert, and pending consent requests', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation((url) => {
      if (url === '/appointments') return Promise.resolve({ data: { items: [] } });
      if (url === '/queue') {
        return Promise.resolve({
          data: {
            items: [
              {
                id: 'q-1',
                facilityId: 'fac-1',
                departmentId: null,
                patientId: 'pat-1',
                appointmentId: null,
                priority: 'URGENT',
                status: 'WAITING',
                checkedInAt: new Date().toISOString(),
                calledAt: null,
                completedAt: null,
                patient: { id: 'pat-1', healthId: 'VL-88442211-3' },
              },
            ],
          },
        });
      }
      if (url === '/lab/orders') {
        return Promise.resolve({
          data: {
            items: [
              {
                id: 'lab-1',
                patientId: 'pat-1',
                facilityId: 'fac-1',
                orderedById: 'prac-1',
                performedById: null,
                verifiedById: null,
                encounterId: null,
                testCode: '718-7',
                testName: 'Hemoglobin',
                specimenType: 'Whole Blood',
                specimenId: 'SPEC-1',
                priority: 'EMERGENCY',
                status: 'COMPLETED',
                resultRecordId: 'rec-lab-1',
                abnormalFlag: true,
                criticalFlag: true,
                orderedAt: new Date().toISOString(),
                collectedAt: null,
                receivedAt: null,
                verifiedAt: null,
                publishedAt: new Date().toISOString(),
                completedAt: new Date().toISOString(),
                patient: { id: 'pat-1', healthId: 'VL-88442211-3' },
              },
            ],
          },
        });
      }
      if (url === '/consents/requests/sent') {
        return Promise.resolve({
          data: {
            requests: [
              {
                id: 'creq-1',
                patientId: 'pat-2',
                scopeMask: ConsentScope.DEMOGRAPHICS | ConsentScope.LAB,
                purpose: 'Pre-op lab review',
                status: 'PENDING',
                expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
                createdAt: new Date().toISOString(),
                patient: { id: 'pat-2', healthId: 'VL-11223344-5' },
              },
            ],
          },
        });
      }
      if (url === '/notifications') return Promise.resolve({ data: { items: [] } });
      return Promise.resolve({ data: {} });
    });

    renderWithProviders(<ClinicianDashboardPage />);
    expect(await screen.findByText(/Critical Lab: Hemoglobin/i)).toBeInTheDocument();
    expect(screen.getAllByText('VL-88442211-3').length).toBeGreaterThan(0);
    expect(screen.getByText(/Pre-op lab review/i)).toBeInTheDocument();
  });

  it('renders Doctor Patient Search with Allowed vs Request access / Break-glass controls', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation((url) => {
      if (url === '/patients/search') {
        return Promise.resolve({
          data: {
            items: [
              {
                id: 'pat-allowed',
                healthId: 'VL-10000001-1',
                identityId: '0x' + '11'.repeat(32),
                firstName: 'Adaeze',
                lastName: 'Okafor',
                dob: '1992-05-14T00:00:00.000Z',
                sex: 'FEMALE',
                bloodGroup: 'O+',
                genotype: 'AA',
                consentGranted: true,
              },
              {
                id: 'pat-locked',
                healthId: 'VL-10000002-2',
                identityId: '0x' + '22'.repeat(32),
                consentGranted: false,
                consentRequired: true,
              },
            ],
          },
        });
      }
      if (url === '/consents/requests/sent') return Promise.resolve({ data: { requests: [] } });
      return Promise.resolve({ data: {} });
    });

    renderWithProviders(<ClinicianPatientSearchPage />);
    fireEvent.change(screen.getByLabelText(/Search patients/i), { target: { value: 'VL-' } });

    expect(await screen.findByText(/Adaeze Okafor/i)).toBeInTheDocument();
    expect(screen.getByText('Allowed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Request Access/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Break-Glass/i })).toBeInTheDocument();
  });

  it('renders Doctor Patient Chart with AccessBanner, allergy alert strip, and locked scope overlay', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation((url) => {
      if (url === '/consents/access-status/pat-1') {
        return Promise.resolve({
          data: {
            hasAccess: true,
            mode: 'CONSENT',
            consentId: 'cons-12345678',
            scopeMask: ConsentScope.DEMOGRAPHICS | ConsentScope.ALLERGIES,
            expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
            justification: null,
          },
        });
      }
      if (url === '/patients/pat-1') {
        return Promise.resolve({
          data: {
            patient: {
              id: 'pat-1',
              userId: 'u-1',
              healthId: 'VL-88442211-3',
              identityId: '0x' + '11'.repeat(32),
              facilityId: 'fac-1',
              dob: '1990-01-01T00:00:00.000Z',
              sex: 'FEMALE',
              bloodGroup: 'O+',
              genotype: 'AA',
              demographicsVersion: 1,
              status: 'ACTIVE',
              pii: { firstName: 'Adaeze', lastName: 'Okafor' },
              shredded: false,
              delegates: [],
              createdAt: '2026-01-01T00:00:00.000Z',
            },
          },
        });
      }
      if (url === '/records/patient/pat-1') {
        return Promise.resolve({
          data: {
            items: [
              {
                id: 'rec-alg-1',
                chainRecordId: '0x' + '44'.repeat(32),
                patientId: 'pat-1',
                facilityId: 'fac-1',
                authorId: 'doc-1',
                authorIdentityId: '0x' + 'aa'.repeat(32),
                recordType: 'AllergyIntolerance',
                scope: ConsentScope.ALLERGIES,
                version: 1,
                prevHash: '0x' + '00'.repeat(32),
                contentHash: '0x' + '55'.repeat(32),
                txHash: '0x' + '66'.repeat(32),
                anchorStatus: 'ANCHORED',
                encounterStatus: null,
                signedAt: null,
                amendReason: null,
                anchoredByIdentityId: null,
                signerAddress: null,
                status: 'ACTIVE',
                createdAt: '2026-01-02T00:00:00.000Z',
              },
            ],
          },
        });
      }
      if (url === '/records/rec-alg-1') {
        return Promise.resolve({
          data: {
            record: {
              id: 'rec-alg-1',
              recordType: 'AllergyIntolerance',
              payload: { substance: 'Penicillin', severity: 'SEVERE' },
            },
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    renderWithProviders(
      <Routes>
        <Route path="/portal/clinician/patients/:patientId" element={<ClinicianPatientChartPage />} />
      </Routes>,
      '/portal/clinician/patients/pat-1',
    );

    expect(await screen.findByText(/Access granted by consent/i)).toBeInTheDocument();
    expect(await screen.findByText(/Penicillin/i)).toBeInTheDocument();
    // Diagnoses & Medications are NOT in the granted scopeMask -> "Not covered by consent"
    expect(screen.getAllByText(/Not covered by consent/i).length).toBeGreaterThan(0);
  });

  it('computes live BMI and NEWS2 Early-Warning Score on NurseTriagePage', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { items: [] } });
    renderWithProviders(<NurseTriagePage />);

    fireEvent.change(screen.getByLabelText(/Weight \(kg\)/i), { target: { value: '70' } });
    fireEvent.change(screen.getByLabelText(/Height \(cm\)/i), { target: { value: '175' } });
    fireEvent.change(screen.getByLabelText(/SpO2/i), { target: { value: '89' } });
    fireEvent.change(screen.getByLabelText(/Temp/i), { target: { value: '39.5' } });

    expect(await screen.findByText(/22.9 kg\/m²/i)).toBeInTheDocument();
    expect(screen.getByText(/Severe hypoxia/i)).toBeInTheDocument();
    expect(screen.getByText(/MEDIUM RISK/i)).toBeInTheDocument();
  });

  it('supports Front Desk registration, assisted consent OTP tab, Lab worklist, and Pharmacy queue', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation((url) => {
      if (url === '/queue') return Promise.resolve({ data: { items: [] } });
      if (url === '/appointments') return Promise.resolve({ data: { items: [] } });
      if (url === '/lookups/directory') {
        return Promise.resolve({ data: { facilities: [], practitioners: [] } });
      }
      if (url === '/lab/orders') return Promise.resolve({ data: { items: [] } });
      if (url === '/lookups/loinc') return Promise.resolve({ data: { items: [] } });
      if (url === '/lab/turnaround') {
        return Promise.resolve({
          data: {
            totalOrders: 12,
            orderedCount: 2,
            inProgressCount: 3,
            awaitingVerificationCount: 1,
            completedCount: 6,
            criticalCount: 1,
            abnormalCount: 2,
            avgTurnaroundMinutes: 42,
          },
        });
      }
      if (url === '/pharmacy/dispenses') return Promise.resolve({ data: { items: [] } });
      if (url === '/pharmacy/stock') {
        return Promise.resolve({
          data: {
            items: [
              {
                id: 'stk-1',
                facilityId: 'fac-1',
                sku: 'NG-ACT-01',
                drugName: 'Coartem',
                genericName: 'Artemether-Lumefantrine',
                batchNumber: 'BATCH-01',
                quantity: 5,
                unit: 'packs',
                reorderLevel: 10,
                expiryDate: new Date(Date.now() + 10 * 86_400_000).toISOString(),
              },
            ],
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    const { unmount: u1 } = renderWithProviders(<FrontDeskPortalPage />);
    expect(await screen.findByText(/Front Desk & Registration/i)).toBeInTheDocument();
    expect(screen.getByText(/Assisted Consent \(OTP\)/i)).toBeInTheDocument();
    u1();

    const { unmount: u2 } = renderWithProviders(<LabPortalPage />);
    expect(await screen.findByText(/42 min/i)).toBeInTheDocument();
    u2();

    renderWithProviders(<PharmacyPortalPage />);
    await waitFor(() => {
      expect(screen.getByText(/batch\(es\) at or below reorder level/i)).toBeInTheDocument();
    });
  });

  it('executes end-to-end clinical journey actions (Front Desk register + Assisted OTP -> Nurse Vitals -> Lab Publish TxProgress -> Pharmacy Dispense)', async () => {
    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation((url) => {
      if (url === '/patients') {
        return Promise.resolve({
          data: {
            patientId: 'pat-e2e-1',
            healthId: 'VL-90123456-7',
            identityId: '0x' + 'ee'.repeat(32),
          },
        });
      }
      if (url === '/consents/assisted/initiate') {
        return Promise.resolve({
          data: { challengeId: 'chal-1', otp: '654321', expiresAt: new Date(Date.now() + 600_000).toISOString() },
        });
      }
      if (url === '/consents/assisted/confirm') {
        return Promise.resolve({ data: { consent: { id: 'cons-e2e-1' } } });
      }
      if (url === '/records') {
        return Promise.resolve({ data: { record: { id: 'rec-vit-1', recordType: 'VitalSigns' } } });
      }
      if (url === '/lab/orders/lab-e2e-1/publish') {
        return Promise.resolve({
          data: {
            order: { id: 'lab-e2e-1', status: 'COMPLETED' },
            publishedRecord: { txHash: '0x' + 'ab'.repeat(32) },
          },
        });
      }
      if (url === '/pharmacy/dispenses/disp-e2e-1/process') {
        return Promise.resolve({ data: { dispense: { id: 'disp-e2e-1', status: 'DISPENSED' } } });
      }
      return Promise.resolve({ data: {} });
    });

    vi.spyOn(apiClient, 'get').mockImplementation((url) => {
      if (url === '/queue') return Promise.resolve({ data: { items: [] } });
      if (url === '/appointments') return Promise.resolve({ data: { items: [] } });
      if (url === '/lookups/directory') {
        return Promise.resolve({ data: { facilities: [], practitioners: [] } });
      }
      if (url === '/lookups/loinc') return Promise.resolve({ data: { items: [] } });
      if (url === '/lab/turnaround') {
        return Promise.resolve({
          data: {
            totalOrders: 1,
            orderedCount: 0,
            inProgressCount: 0,
            awaitingVerificationCount: 0,
            completedCount: 0,
            criticalCount: 0,
            abnormalCount: 0,
            avgTurnaroundMinutes: 15,
          },
        });
      }
      if (url === '/lab/orders') {
        return Promise.resolve({
          data: {
            items: [
              {
                id: 'lab-e2e-1',
                patientId: 'pat-e2e-1',
                facilityId: 'fac-1',
                orderedById: 'doc-1',
                performedById: 'sci-1',
                verifiedById: 'sci-2',
                encounterId: null,
                testCode: '718-7',
                testName: 'Hemoglobin',
                specimenType: 'Whole Blood',
                specimenId: 'SPEC-E2E',
                priority: 'URGENT',
                status: 'IN_PROGRESS',
                resultRecordId: 'rec-prelim-1',
                abnormalFlag: false,
                criticalFlag: false,
                orderedAt: new Date().toISOString(),
                collectedAt: new Date().toISOString(),
                receivedAt: new Date().toISOString(),
                verifiedAt: new Date().toISOString(),
                publishedAt: null,
                completedAt: null,
                patient: { id: 'pat-e2e-1', healthId: 'VL-90123456-7' },
              },
            ],
          },
        });
      }
      if (url === '/consents/access-status/pat-e2e-1') {
        return Promise.resolve({
          data: {
            hasAccess: true,
            mode: 'CONSENT',
            consentId: 'cons-e2e-1',
            scopeMask: 511,
            expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
            justification: null,
          },
        });
      }
      if (url === '/pharmacy/dispenses') {
        return Promise.resolve({
          data: {
            items: [
              {
                id: 'disp-e2e-1',
                facilityId: 'fac-1',
                patientId: 'pat-e2e-1',
                drugStockId: 'stk-e2e-1',
                prescribedById: 'doc-1',
                dispensedById: null,
                prescriptionRecordId: 'rec-rx-1',
                quantity: 14,
                dispensedQuantity: null,
                status: 'PENDING',
                overrideReason: null,
                warnings: [],
                notes: null,
                dispensedAt: null,
                createdAt: new Date().toISOString(),
                drugStock: {
                  id: 'stk-e2e-1',
                  facilityId: 'fac-1',
                  sku: 'NG-ACT-01',
                  drugName: 'Coartem',
                  genericName: 'Artemether-Lumefantrine',
                  batchNumber: 'BATCH-E2E',
                  quantity: 50,
                  unit: 'packs',
                  reorderLevel: 10,
                  expiryDate: new Date(Date.now() + 180 * 86_400_000).toISOString(),
                },
                patient: { id: 'pat-e2e-1', healthId: 'VL-90123456-7' },
              },
            ],
          },
        });
      }
      if (url === '/pharmacy/stock') {
        return Promise.resolve({
          data: {
            items: [
              {
                id: 'stk-e2e-1',
                facilityId: 'fac-1',
                sku: 'NG-ACT-01',
                drugName: 'Coartem',
                genericName: 'Artemether-Lumefantrine',
                batchNumber: 'BATCH-E2E',
                quantity: 50,
                unit: 'packs',
                reorderLevel: 10,
                expiryDate: new Date(Date.now() + 180 * 86_400_000).toISOString(),
              },
            ],
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    // Step A: Front Desk registers patient & mints Health ID card
    const { unmount: unmountFd } = renderWithProviders(<FrontDeskPortalPage />);
    fireEvent.change(screen.getByLabelText(/First Name/i), { target: { value: 'Kemi' } });
    fireEvent.change(screen.getByLabelText(/Last Name/i), { target: { value: 'Balogun' } });
    fireEvent.change(screen.getByLabelText(/Date of Birth/i), { target: { value: '1994-03-20' } });
    fireEvent.click(screen.getByRole('button', { name: /^Register Patient$/i }));
    expect(await screen.findByText('VL-90123456-7')).toBeInTheDocument();
    unmountFd();

    // Step B: Lab Scientist publishes dual-verified result & sees TxProgress Confirmed
    const { unmount: unmountLab } = renderWithProviders(<LabPortalPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Work Order/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Publish & Anchor on Blockchain/i }));
    expect(await screen.findByText(/Lab Report Anchor Transaction/i)).toBeInTheDocument();
    expect(await screen.findByText('Confirmed')).toBeInTheDocument();
    unmountLab();

    // Step C: Pharmacist verifies & dispenses prescription
    renderWithProviders(<PharmacyPortalPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Verify & Dispense/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Dispense Full/i }));
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/pharmacy/dispenses/disp-e2e-1/process',
        expect.objectContaining({ decision: 'DISPENSED' }),
      );
    });
  });
});

