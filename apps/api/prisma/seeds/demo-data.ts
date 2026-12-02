import crypto from 'node:crypto';
import { ethers } from 'ethers';
import {
  AnchorStatus,
  AppointmentStatus,
  BreakGlassReviewStatus,
  ConsentRequestStatus,
  DispenseStatus,
  FacilityStatus,
  LabOrderStatus,
  PatientStatus,
  ProviderStatus,
  QueuePriority,
  QueueStatus,
  RecordStatus,
  Regulator,
  Role,
  Sex,
  UserStatus,
  WalletStatus,
  WalletType,
} from '@prisma/client';
import type { PrismaClient } from '@prisma/client';
import { authenticator } from 'otplib';
import { ConsentScope, LINK_WALLET_TYPES, buildEip712Domain } from '@vitaledger/shared';
import { env } from '../../src/config/env.js';
import { hashPassword } from '../../src/services/auth.service.js';
import { buildAndAnchorAuditBatch } from '../../src/services/audit.service.js';
import { chainService } from '../../src/services/chain.service.js';
import {
  createPatientDek,
  deriveFacilityId,
  derivePatientId,
  derivePractitionerId,
  encryptPiiBundle,
  encryptRecord,
  encryptSecret,
  sha256Hex,
} from '../../src/services/crypto.service.js';
import { computePhoneHash } from '../../src/services/patient.service.js';
import { provisionManagedWallet } from '../../src/services/wallet.service.js';

export const DEMO_PASSWORD = 'VitaLedger#2026!';
export const DEMO_MFA_TEST_CODE = '000000';

// Hardhat Account #5 — well-known local test account ONLY (never use with real funds)
export const DEMO_PATIENT1_EXTERNAL_WALLET = '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc';
export const DEMO_PATIENT1_EXTERNAL_KEY =
  '0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba';

interface FacilitySpec {
  code: string;
  name: string;
  type: string;
  address: string;
  state: string;
  phone: string;
  email: string;
  departments: readonly { code: string; name: string }[];
}

const FACILITIES: readonly FacilitySpec[] = [
  {
    code: 'LUTH-NG',
    name: 'Lagos University Teaching Hospital',
    type: 'TEACHING_HOSPITAL',
    address: 'Ishaga Road, Idi-Araba, Surulere, Lagos',
    state: 'Lagos',
    phone: '+2348010001001',
    email: 'info@luth.demo.vitaledger.org',
    departments: [
      { code: 'GEN-MED', name: 'General Medicine' },
      { code: 'PAED', name: 'Paediatrics' },
      { code: 'OBGYN', name: 'Obstetrics & Gynaecology' },
      { code: 'CARD', name: 'Cardiology' },
      { code: 'LAB', name: 'Clinical Pathology' },
      { code: 'PHARM', name: 'Hospital Pharmacy' },
      { code: 'ER', name: 'Accident & Emergency' },
    ],
  },
  {
    code: 'EKO-CLN',
    name: 'Eko Specialist Clinic',
    type: 'PRIVATE_CLINIC',
    address: '14 Adeola Odeku Street, Victoria Island, Lagos',
    state: 'Lagos',
    phone: '+2348010002002',
    email: 'care@ekoclinic.demo.vitaledger.org',
    departments: [
      { code: 'FAMILY', name: 'Family Medicine' },
      { code: 'INTERN', name: 'Internal Medicine' },
      { code: 'PHARM', name: 'Outpatient Pharmacy' },
    ],
  },
  {
    code: 'PCL-LAB',
    name: 'PathCare Diagnostics Lagos',
    type: 'DIAGNOSTIC_LAB',
    address: '42 Allen Avenue, Ikeja, Lagos',
    state: 'Lagos',
    phone: '+2348010003003',
    email: 'lab@pathcare.demo.vitaledger.org',
    departments: [
      { code: 'CHEM', name: 'Chemical Pathology' },
      { code: 'HAEM', name: 'Haematology' },
      { code: 'MICRO', name: 'Medical Microbiology' },
    ],
  },
];

interface StaffSpec {
  email: string;
  firstName: string;
  lastName: string;
  phone: string;
  role: Role;
  facilityCode?: string;
  deptCode?: string;
  practitioner?: {
    regulator: Regulator;
    licenceNumber: string;
    specialty: string;
  };
}

const STAFF: readonly StaffSpec[] = [
  {
    email: 'superadmin@demo.vitaledger.org',
    firstName: 'Chinedu',
    lastName: 'Eze',
    phone: '+2348091000001',
    role: Role.SUPER_ADMIN,
  },
  {
    email: 'auditor@demo.vitaledger.org',
    firstName: 'Hauwa',
    lastName: 'Abdullahi',
    phone: '+2348091000002',
    role: Role.AUDITOR,
  },
  {
    email: 'admin.luth@demo.vitaledger.org',
    firstName: 'Babatunde',
    lastName: 'Adeyemi',
    phone: '+2348091000003',
    role: Role.FACILITY_ADMIN,
    facilityCode: 'LUTH-NG',
  },
  {
    email: 'admin.eko@demo.vitaledger.org',
    firstName: 'Ngozi',
    lastName: 'Nwosu',
    phone: '+2348091000004',
    role: Role.FACILITY_ADMIN,
    facilityCode: 'EKO-CLN',
  },
  {
    email: 'doctor.luth@demo.vitaledger.org',
    firstName: 'Emeka',
    lastName: 'Okafor',
    phone: '+2348091000005',
    role: Role.DOCTOR,
    facilityCode: 'LUTH-NG',
    deptCode: 'GEN-MED',
    practitioner: {
      regulator: Regulator.MDCN,
      licenceNumber: 'MDCN/R/48219',
      specialty: 'Internal Medicine',
    },
  },
  {
    email: 'doctor.eko@demo.vitaledger.org',
    firstName: 'Folake',
    lastName: 'Balogun',
    phone: '+2348091000006',
    role: Role.DOCTOR,
    facilityCode: 'EKO-CLN',
    deptCode: 'FAMILY',
    practitioner: {
      regulator: Regulator.MDCN,
      licenceNumber: 'MDCN/R/51904',
      specialty: 'Family Medicine',
    },
  },
  {
    email: 'nurse.luth@demo.vitaledger.org',
    firstName: 'Aisha',
    lastName: 'Yusuf',
    phone: '+2348091000007',
    role: Role.NURSE,
    facilityCode: 'LUTH-NG',
    deptCode: 'GEN-MED',
    practitioner: {
      regulator: Regulator.NMCN,
      licenceNumber: 'NMCN/RN/72814',
      specialty: 'General Nursing',
    },
  },
  {
    email: 'frontdesk.luth@demo.vitaledger.org',
    firstName: 'Tunde',
    lastName: 'Bakare',
    phone: '+2348091000008',
    role: Role.FRONT_DESK,
    facilityCode: 'LUTH-NG',
    deptCode: 'GEN-MED',
  },
  {
    email: 'lab1.luth@demo.vitaledger.org',
    firstName: 'Ibrahim',
    lastName: 'Musa',
    phone: '+2348091000009',
    role: Role.LAB_SCIENTIST,
    facilityCode: 'LUTH-NG',
    deptCode: 'LAB',
    practitioner: {
      regulator: Regulator.MLSCN,
      licenceNumber: 'MLSCN/LS/33102',
      specialty: 'Clinical Pathology',
    },
  },
  {
    email: 'lab2.pcl@demo.vitaledger.org',
    firstName: 'Chioma',
    lastName: 'Uche',
    phone: '+2348091000010',
    role: Role.LAB_SCIENTIST,
    facilityCode: 'PCL-LAB',
    deptCode: 'HAEM',
    practitioner: {
      regulator: Regulator.MLSCN,
      licenceNumber: 'MLSCN/LS/33845',
      specialty: 'Haematology',
    },
  },
  {
    email: 'pharmacist.luth@demo.vitaledger.org',
    firstName: 'Oluwaseun',
    lastName: 'Ogunleye',
    phone: '+2348091000011',
    role: Role.PHARMACIST,
    facilityCode: 'LUTH-NG',
    deptCode: 'PHARM',
    practitioner: {
      regulator: Regulator.PCN,
      licenceNumber: 'PCN/PH/29481',
      specialty: 'Clinical Pharmacy',
    },
  },
];

// 60 realistic synthetic Nigerian patient names (strictly synthetic demo personas)
const SYNTHETIC_PATIENTS: readonly {
  firstName: string;
  lastName: string;
  sex: Sex;
  bloodGroup: string;
  genotype: string;
  profile: 'MALARIA' | 'HYPERTENSION' | 'DIABETES' | 'SICKLE_CELL' | 'ANTENATAL' | 'PAEDIATRIC';
  birthYear: number;
  city: string;
}[] = [
  // Primary demo patients (#1-#6)
  { firstName: 'Adaeze', lastName: 'Okafor', sex: Sex.FEMALE, bloodGroup: 'O+', genotype: 'AA', profile: 'HYPERTENSION', birthYear: 1988, city: 'Surulere, Lagos' },
  { firstName: 'Musa', lastName: 'Ibrahim', sex: Sex.MALE, bloodGroup: 'A+', genotype: 'AS', profile: 'DIABETES', birthYear: 1979, city: 'Ikeja, Lagos' },
  { firstName: 'Chidinma', lastName: 'Nwankwo', sex: Sex.FEMALE, bloodGroup: 'B+', genotype: 'SS', profile: 'SICKLE_CELL', birthYear: 1998, city: 'Yaba, Lagos' },
  { firstName: 'Oluwatobi', lastName: 'Adebayo', sex: Sex.MALE, bloodGroup: 'O+', genotype: 'AA', profile: 'MALARIA', birthYear: 1991, city: 'Lekki, Lagos' },
  { firstName: 'Zainab', lastName: 'Bello', sex: Sex.FEMALE, bloodGroup: 'AB+', genotype: 'AA', profile: 'ANTENATAL', birthYear: 1995, city: 'Gbagada, Lagos' },
  { firstName: 'Kelechi', lastName: 'Onyeka', sex: Sex.MALE, bloodGroup: 'O+', genotype: 'AA', profile: 'PAEDIATRIC', birthYear: 2022, city: 'Surulere, Lagos' },
  // #7-#60 (balanced across all 6 clinical profiles)
  { firstName: 'Ayodeji', lastName: 'Fashola', sex: Sex.MALE, bloodGroup: 'A+', genotype: 'AA', profile: 'MALARIA', birthYear: 1985, city: 'Ikorodu, Lagos' },
  { firstName: 'Nneka', lastName: 'Obi', sex: Sex.FEMALE, bloodGroup: 'O-', genotype: 'AA', profile: 'HYPERTENSION', birthYear: 1972, city: 'Festac, Lagos' },
  { firstName: 'Sadiq', lastName: 'Danladi', sex: Sex.MALE, bloodGroup: 'B+', genotype: 'AS', profile: 'DIABETES', birthYear: 1968, city: 'Apapa, Lagos' },
  { firstName: 'Efe', lastName: 'Oghogho', sex: Sex.FEMALE, bloodGroup: 'O+', genotype: 'SS', profile: 'SICKLE_CELL', birthYear: 2001, city: 'Ajah, Lagos' },
  { firstName: 'Halima', lastName: 'Suleiman', sex: Sex.FEMALE, bloodGroup: 'A+', genotype: 'AA', profile: 'ANTENATAL', birthYear: 1994, city: 'Maryland, Lagos' },
  { firstName: 'Temiloluwa', lastName: 'Ojo', sex: Sex.FEMALE, bloodGroup: 'B+', genotype: 'AA', profile: 'PAEDIATRIC', birthYear: 2023, city: 'Ogba, Lagos' },
  { firstName: 'Uchenna', lastName: 'Ezeji', sex: Sex.MALE, bloodGroup: 'O+', genotype: 'AA', profile: 'MALARIA', birthYear: 1990, city: 'Isolo, Lagos' },
  { firstName: 'Funmilayo', lastName: 'Kolawole', sex: Sex.FEMALE, bloodGroup: 'A+', genotype: 'AA', profile: 'HYPERTENSION', birthYear: 1965, city: 'Anthony, Lagos' },
  { firstName: 'Garba', lastName: 'Tanko', sex: Sex.MALE, bloodGroup: 'O+', genotype: 'AA', profile: 'DIABETES', birthYear: 1974, city: 'Agege, Lagos' },
  { firstName: 'Amarachi', lastName: 'Chukwu', sex: Sex.FEMALE, bloodGroup: 'B-', genotype: 'SS', profile: 'SICKLE_CELL', birthYear: 1997, city: 'Mushin, Lagos' },
  { firstName: 'Bukola', lastName: 'Akinola', sex: Sex.FEMALE, bloodGroup: 'O+', genotype: 'AS', profile: 'ANTENATAL', birthYear: 1993, city: 'Ikoyi, Lagos' },
  { firstName: 'Damilare', lastName: 'Adetola', sex: Sex.MALE, bloodGroup: 'A+', genotype: 'AA', profile: 'PAEDIATRIC', birthYear: 2021, city: 'Magodo, Lagos' },
  { firstName: 'Ifeanyi', lastName: 'Madu', sex: Sex.MALE, bloodGroup: 'B+', genotype: 'AA', profile: 'MALARIA', birthYear: 1989, city: 'Ojodu, Lagos' },
  { firstName: 'Abimbola', lastName: 'Oladipo', sex: Sex.FEMALE, bloodGroup: 'O+', genotype: 'AA', profile: 'HYPERTENSION', birthYear: 1970, city: 'Oshodi, Lagos' },
  { firstName: 'Yakubu', lastName: 'Mohammed', sex: Sex.MALE, bloodGroup: 'AB+', genotype: 'AA', profile: 'DIABETES', birthYear: 1969, city: 'Ketu, Lagos' },
  { firstName: 'Osas', lastName: 'Igbinedion', sex: Sex.MALE, bloodGroup: 'O+', genotype: 'SS', profile: 'SICKLE_CELL', birthYear: 2003, city: 'Ebute-Metta, Lagos' },
  { firstName: 'Chiamaka', lastName: 'Nnamdi', sex: Sex.FEMALE, bloodGroup: 'A+', genotype: 'AA', profile: 'ANTENATAL', birthYear: 1996, city: 'Victoria Island, Lagos' },
  { firstName: 'Nifemi', lastName: 'Bamidele', sex: Sex.FEMALE, bloodGroup: 'O+', genotype: 'AA', profile: 'PAEDIATRIC', birthYear: 2024, city: 'Sangotedo, Lagos' },
  { firstName: 'Kabiru', lastName: 'Lawal', sex: Sex.MALE, bloodGroup: 'O+', genotype: 'AS', profile: 'MALARIA', birthYear: 1984, city: 'Badagry, Lagos' },
  { firstName: 'Modupe', lastName: 'Alabi', sex: Sex.FEMALE, bloodGroup: 'A-', genotype: 'AA', profile: 'HYPERTENSION', birthYear: 1962, city: 'Shomolu, Lagos' },
  { firstName: 'Chukwudi', lastName: 'Anosike', sex: Sex.MALE, bloodGroup: 'B+', genotype: 'AA', profile: 'DIABETES', birthYear: 1975, city: 'Amuwo-Odofin, Lagos' },
  { firstName: 'Kemi', lastName: 'Fagbemi', sex: Sex.FEMALE, bloodGroup: 'O+', genotype: 'SS', profile: 'SICKLE_CELL', birthYear: 1999, city: 'Bariga, Lagos' },
  { firstName: 'Fatima', lastName: 'Abubakar', sex: Sex.FEMALE, bloodGroup: 'B+', genotype: 'AA', profile: 'ANTENATAL', birthYear: 1992, city: 'Alimosho, Lagos' },
  { firstName: 'Chisom', lastName: 'Okonkwo', sex: Sex.MALE, bloodGroup: 'A+', genotype: 'AA', profile: 'PAEDIATRIC', birthYear: 2022, city: 'Surulere, Lagos' },
  { firstName: 'Segun', lastName: 'Olatunji', sex: Sex.MALE, bloodGroup: 'O+', genotype: 'AA', profile: 'MALARIA', birthYear: 1987, city: 'Egbeda, Lagos' },
  { firstName: 'Ekaette', lastName: 'Bassey', sex: Sex.FEMALE, bloodGroup: 'O+', genotype: 'AA', profile: 'HYPERTENSION', birthYear: 1967, city: 'Ilupeju, Lagos' },
  { firstName: 'Nuhu', lastName: 'Aliyu', sex: Sex.MALE, bloodGroup: 'A+', genotype: 'AS', profile: 'DIABETES', birthYear: 1971, city: 'Mile 2, Lagos' },
  { firstName: 'Toluwanimi', lastName: 'Sanni', sex: Sex.MALE, bloodGroup: 'B+', genotype: 'SS', profile: 'SICKLE_CELL', birthYear: 2002, city: 'Ikotun, Lagos' },
  { firstName: 'Ijeoma', lastName: 'Okafor', sex: Sex.FEMALE, bloodGroup: 'O+', genotype: 'AA', profile: 'ANTENATAL', birthYear: 1995, city: 'Palmgrove, Lagos' },
  { firstName: 'Amina', lastName: 'Usman', sex: Sex.FEMALE, bloodGroup: 'AB-', genotype: 'AA', profile: 'PAEDIATRIC', birthYear: 2023, city: 'Ikeja, Lagos' },
  { firstName: 'Gbolahan', lastName: 'Ogunbiyi', sex: Sex.MALE, bloodGroup: 'A+', genotype: 'AA', profile: 'MALARIA', birthYear: 1993, city: 'Ogudu, Lagos' },
  { firstName: 'Patience', lastName: 'Ekpo', sex: Sex.FEMALE, bloodGroup: 'B+', genotype: 'AA', profile: 'HYPERTENSION', birthYear: 1964, city: 'Obanikoro, Lagos' },
  { firstName: 'Bello', lastName: 'Kano', sex: Sex.MALE, bloodGroup: 'O+', genotype: 'AA', profile: 'DIABETES', birthYear: 1976, city: 'Ijesha, Lagos' },
  { firstName: 'Obinna', lastName: 'Nwachukwu', sex: Sex.MALE, bloodGroup: 'A+', genotype: 'SS', profile: 'SICKLE_CELL', birthYear: 2000, city: 'Okota, Lagos' },
  { firstName: 'Sade', lastName: 'Oyedepo', sex: Sex.FEMALE, bloodGroup: 'O+', genotype: 'AA', profile: 'ANTENATAL', birthYear: 1991, city: 'Omole, Lagos' },
  { firstName: 'Inioluwa', lastName: 'Coker', sex: Sex.MALE, bloodGroup: 'O-', genotype: 'AA', profile: 'PAEDIATRIC', birthYear: 2021, city: 'Gbagada, Lagos' },
  { firstName: 'Terkimbi', lastName: 'Ortom', sex: Sex.MALE, bloodGroup: 'B+', genotype: 'AA', profile: 'MALARIA', birthYear: 1986, city: 'Ipaja, Lagos' },
  { firstName: 'Yewande', lastName: 'Oni', sex: Sex.FEMALE, bloodGroup: 'A+', genotype: 'AS', profile: 'HYPERTENSION', birthYear: 1966, city: 'Yaba, Lagos' },
  { firstName: 'Ezekiel', lastName: 'Danjuma', sex: Sex.MALE, bloodGroup: 'O+', genotype: 'AA', profile: 'DIABETES', birthYear: 1973, city: 'Ojo, Lagos' },
  { firstName: 'Ngozika', lastName: 'Ibe', sex: Sex.FEMALE, bloodGroup: 'AB+', genotype: 'SS', profile: 'SICKLE_CELL', birthYear: 1996, city: 'Satellite Town, Lagos' },
  { firstName: 'Maimuna', lastName: 'Sani', sex: Sex.FEMALE, bloodGroup: 'A+', genotype: 'AA', profile: 'ANTENATAL', birthYear: 1997, city: 'Abule-Egba, Lagos' },
  { firstName: 'Somtochukwu', lastName: 'Agu', sex: Sex.MALE, bloodGroup: 'O+', genotype: 'AA', profile: 'PAEDIATRIC', birthYear: 2024, city: 'Festac, Lagos' },
  { firstName: 'Tari', lastName: 'Briggs', sex: Sex.MALE, bloodGroup: 'O+', genotype: 'AA', profile: 'MALARIA', birthYear: 1992, city: 'Lekki Phase 1, Lagos' },
  { firstName: 'Jumoke', lastName: 'Adegoke', sex: Sex.FEMALE, bloodGroup: 'B+', genotype: 'AA', profile: 'HYPERTENSION', birthYear: 1961, city: 'Surulere, Lagos' },
  { firstName: 'Haruna', lastName: 'Shehu', sex: Sex.MALE, bloodGroup: 'A+', genotype: 'AA', profile: 'DIABETES', birthYear: 1978, city: 'Ketu, Lagos' },
  { firstName: 'Eniola', lastName: 'Fadeyi', sex: Sex.FEMALE, bloodGroup: 'O+', genotype: 'SS', profile: 'SICKLE_CELL', birthYear: 2004, city: 'Agege, Lagos' },
  { firstName: 'Precious', lastName: 'Osei', sex: Sex.FEMALE, bloodGroup: 'B+', genotype: 'AS', profile: 'ANTENATAL', birthYear: 1994, city: 'Ikeja GRA, Lagos' },
  { firstName: 'Oreoluwa', lastName: 'Lawanson', sex: Sex.FEMALE, bloodGroup: 'O+', genotype: 'AA', profile: 'PAEDIATRIC', birthYear: 2022, city: 'Maryland, Lagos' },
  { firstName: 'Chibuzo', lastName: 'Amadi', sex: Sex.MALE, bloodGroup: 'A+', genotype: 'AA', profile: 'MALARIA', birthYear: 1983, city: 'Isolo, Lagos' },
  { firstName: 'Rukayat', lastName: 'Balogun', sex: Sex.FEMALE, bloodGroup: 'O+', genotype: 'AA', profile: 'HYPERTENSION', birthYear: 1969, city: 'Epe, Lagos' },
  { firstName: 'Kayode', lastName: 'Shittu', sex: Sex.MALE, bloodGroup: 'B-', genotype: 'AA', profile: 'DIABETES', birthYear: 1977, city: 'Ikorodu, Lagos' },
  { firstName: 'Chinyere', lastName: 'Okorie', sex: Sex.FEMALE, bloodGroup: 'O+', genotype: 'SS', profile: 'SICKLE_CELL', birthYear: 1998, city: 'Yaba, Lagos' },
  { firstName: 'Lilian', lastName: 'Ndem', sex: Sex.FEMALE, bloodGroup: 'A+', genotype: 'AA', profile: 'ANTENATAL', birthYear: 1993, city: 'Ajah, Lagos' },
  { firstName: 'Farouk', lastName: 'Idris', sex: Sex.MALE, bloodGroup: 'O+', genotype: 'AA', profile: 'PAEDIATRIC', birthYear: 2023, city: 'Ogba, Lagos' },
];

function computeLuhnDigit(digits: string): string {
  let sum = 0;
  let shouldDouble = true;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  return String((10 - (sum % 10)) % 10);
}

function deterministicHealthId(index1Based: number): string {
  const body = String(10_000_000 + index1Based);
  return `VL-${body}-${computeLuhnDigit(body)}`;
}

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

function daysFromNow(days: number): Date {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}

function computeAgeBand(birthYear: number): string {
  const age = Math.max(0, new Date().getFullYear() - birthYear);
  const start = Math.floor(age / 10) * 10;
  return `${String(start)}-${String(start + 9)}`;
}

async function isChainAvailable(): Promise<boolean> {
  if (!chainService.getAddresses()) return false;
  try {
    await Promise.race([
      chainService.getProvider().getBlockNumber(),
      new Promise<never>((_, reject) => {
        setTimeout(() => {
          reject(new Error('RPC timeout'));
        }, 2000);
      }),
    ]);
    return true;
  } catch {
    return false;
  }
}

interface SeedRecordBlueprint {
  key: string;
  recordType: string;
  scope: number;
  daysBack: number;
  payload: Record<string, unknown>;
  diagnosisCode?: string;
}

function buildClinicalHistory(
  profile: (typeof SYNTHETIC_PATIENTS)[number]['profile'],
  idx: number,
): SeedRecordBlueprint[] {
  const offset = (idx % 7) * 12;
  switch (profile) {
    case 'MALARIA':
      return [
        {
          key: 'malaria-enc-1',
          recordType: 'Encounter',
          scope: ConsentScope.NOTES,
          daysBack: 920 + offset,
          diagnosisCode: 'B50.9',
          payload: {
            chiefComplaint: 'High-grade intermittent fever, chills, and headache for 3 days',
            subjective: 'Patient reports rigors every evening with malaise and poor appetite.',
            objective: 'Temp 38.9 C, Pulse 98 bpm, mild pallor, spleen not palpable.',
            assessment: 'Uncomplicated Plasmodium falciparum malaria (B50.9)',
            plan: 'Artemether-Lumefantrine 80/480mg BD x 3 days, Paracetamol 1g TDS PRN, oral hydration.',
            icd10Code: 'B50.9',
            encounterType: 'OUTPATIENT',
          },
        },
        {
          key: 'malaria-vitals-1',
          recordType: 'VitalSigns',
          scope: ConsentScope.VITALS,
          daysBack: 920 + offset,
          payload: {
            systolicBp: 118,
            diastolicBp: 76,
            heartRate: 98,
            temperatureC: 38.9,
            respiratoryRate: 20,
            spo2: 98,
            weightKg: 71,
            heightCm: 173,
            bmi: 23.7,
          },
        },
        {
          key: 'malaria-med-1',
          recordType: 'MedicationRequest',
          scope: ConsentScope.MEDICATIONS,
          daysBack: 410 + offset,
          payload: {
            drugName: 'Artemether / Lumefantrine 80mg/480mg',
            genericName: 'Artemether/Lumefantrine',
            dosage: '1 tablet twice daily',
            route: 'ORAL',
            durationDays: 3,
            instructions: 'Take with fatty meal or milk; complete full 6-dose course.',
            status: 'COMPLETED',
          },
        },
        {
          key: 'malaria-lab-1',
          recordType: 'Observation',
          scope: ConsentScope.LAB,
          daysBack: 110 + offset,
          payload: {
            loincCode: '32700-7',
            testName: 'Malaria Parasite Microscopy (Thick Film)',
            value: '++ (Trophozoites of P. falciparum seen)',
            unit: 'parasites/uL',
            referenceRange: 'No parasites seen',
            interpretation: 'ABNORMAL',
          },
        },
      ];
    case 'HYPERTENSION':
      return [
        {
          key: 'htn-cond-1',
          recordType: 'Condition',
          scope: ConsentScope.DIAGNOSES,
          daysBack: 1180 + offset,
          diagnosisCode: 'I10',
          payload: {
            icd10Code: 'I10',
            display: 'Essential (primary) hypertension',
            clinicalStatus: 'ACTIVE',
            severity: 'MODERATE',
            onsetDate: daysAgo(1180 + offset).toISOString().slice(0, 10),
            notes: 'Stage 2 hypertension controlled on dual antihypertensive therapy.',
          },
        },
        {
          key: 'htn-allergy-1',
          recordType: 'AllergyIntolerance',
          scope: ConsentScope.ALLERGIES,
          daysBack: 1100 + offset,
          payload: {
            substance: 'Penicillin (Amoxicillin)',
            category: 'MEDICATION',
            criticality: 'HIGH',
            reaction: 'Urticaria and facial angioedema',
            clinicalStatus: 'ACTIVE',
          },
        },
        {
          key: 'htn-vitals-2023',
          recordType: 'VitalSigns',
          scope: ConsentScope.VITALS,
          daysBack: 780 + offset,
          payload: {
            systolicBp: 154,
            diastolicBp: 96,
            heartRate: 82,
            temperatureC: 36.7,
            respiratoryRate: 16,
            spo2: 99,
            weightKg: 79,
            heightCm: 166,
            bmi: 28.7,
          },
        },
        {
          key: 'htn-vitals-2024',
          recordType: 'VitalSigns',
          scope: ConsentScope.VITALS,
          daysBack: 365 + offset,
          payload: {
            systolicBp: 138,
            diastolicBp: 86,
            heartRate: 76,
            temperatureC: 36.6,
            respiratoryRate: 16,
            spo2: 99,
            weightKg: 76,
            heightCm: 166,
            bmi: 27.6,
          },
        },
        {
          key: 'htn-vitals-recent',
          recordType: 'VitalSigns',
          scope: ConsentScope.VITALS,
          daysBack: 28 + (idx % 10),
          payload: {
            systolicBp: 128,
            diastolicBp: 81,
            heartRate: 72,
            temperatureC: 36.6,
            respiratoryRate: 15,
            spo2: 99,
            weightKg: 74,
            heightCm: 166,
            bmi: 26.9,
          },
        },
        {
          key: 'htn-med-1',
          recordType: 'MedicationRequest',
          scope: ConsentScope.MEDICATIONS,
          daysBack: 28 + (idx % 10),
          payload: {
            drugName: 'Amlodipine 10mg Tablet',
            genericName: 'Amlodipine',
            dosage: '10mg once daily',
            route: 'ORAL',
            durationDays: 90,
            instructions: 'Take every morning; monitor home blood pressure weekly.',
            status: 'ACTIVE',
          },
        },
      ];
    case 'DIABETES':
      return [
        {
          key: 'dm-cond-1',
          recordType: 'Condition',
          scope: ConsentScope.DIAGNOSES,
          daysBack: 1090 + offset,
          diagnosisCode: 'E11.9',
          payload: {
            icd10Code: 'E11.9',
            display: 'Type 2 diabetes mellitus without complications',
            clinicalStatus: 'ACTIVE',
            severity: 'MODERATE',
            onsetDate: daysAgo(1090 + offset).toISOString().slice(0, 10),
            notes: 'Managed on Metformin XR and low-glycaemic Nigerian dietary counselling.',
          },
        },
        {
          key: 'dm-lab-hba1c-old',
          recordType: 'Observation',
          scope: ConsentScope.LAB,
          daysBack: 540 + offset,
          payload: {
            loincCode: '4548-4',
            testName: 'Hemoglobin A1c (HbA1c)',
            value: '8.4',
            unit: '%',
            referenceRange: '4.0 - 5.6 %',
            interpretation: 'ABNORMAL',
          },
        },
        {
          key: 'dm-lab-hba1c-new',
          recordType: 'Observation',
          scope: ConsentScope.LAB,
          daysBack: 45 + (idx % 14),
          payload: {
            loincCode: '4548-4',
            testName: 'Hemoglobin A1c (HbA1c)',
            value: '6.9',
            unit: '%',
            referenceRange: '4.0 - 5.6 %',
            interpretation: 'ABNORMAL',
          },
        },
        {
          key: 'dm-med-1',
          recordType: 'MedicationRequest',
          scope: ConsentScope.MEDICATIONS,
          daysBack: 45 + (idx % 14),
          payload: {
            drugName: 'Metformin 500mg Tablet',
            genericName: 'Metformin',
            dosage: '500mg twice daily with meals',
            route: 'ORAL',
            durationDays: 90,
            instructions: 'Take after breakfast and dinner to reduce GI upset.',
            status: 'ACTIVE',
          },
        },
      ];
    case 'SICKLE_CELL':
      return [
        {
          key: 'scd-cond-1',
          recordType: 'Condition',
          scope: ConsentScope.DIAGNOSES,
          daysBack: 1280 + offset,
          diagnosisCode: 'D57.1',
          payload: {
            icd10Code: 'D57.1',
            display: 'Sickle-cell disease without crisis',
            clinicalStatus: 'ACTIVE',
            severity: 'MODERATE',
            onsetDate: daysAgo(1280 + offset).toISOString().slice(0, 10),
            notes: 'HbSS genotype; steady-state PCV 24%. Regular haematology clinic follow-up.',
          },
        },
        {
          key: 'scd-allergy-1',
          recordType: 'AllergyIntolerance',
          scope: ConsentScope.ALLERGIES,
          daysBack: 950 + offset,
          payload: {
            substance: 'Sulfamethoxazole / Trimethoprim',
            category: 'MEDICATION',
            criticality: 'MODERATE',
            reaction: 'Maculopapular drug rash',
            clinicalStatus: 'ACTIVE',
          },
        },
        {
          key: 'scd-lab-hb',
          recordType: 'Observation',
          scope: ConsentScope.LAB,
          daysBack: 60 + (idx % 15),
          payload: {
            loincCode: '718-7',
            testName: 'Hemoglobin [Mass/volume] in Blood',
            value: '7.9',
            unit: 'g/dL',
            referenceRange: '12.0 - 16.0 g/dL',
            interpretation: 'ABNORMAL',
          },
        },
        {
          key: 'scd-med-1',
          recordType: 'MedicationRequest',
          scope: ConsentScope.MEDICATIONS,
          daysBack: 60 + (idx % 15),
          payload: {
            drugName: 'Hydroxyurea 500mg Capsule',
            genericName: 'Hydroxyurea',
            dosage: '500mg once daily',
            route: 'ORAL',
            durationDays: 60,
            instructions: 'Maintain >= 3L daily hydration; return for FBC check in 4 weeks.',
            status: 'ACTIVE',
          },
        },
      ];
    case 'ANTENATAL':
      return [
        {
          key: 'anc-enc-1',
          recordType: 'Encounter',
          scope: ConsentScope.NOTES,
          daysBack: 180 + offset,
          diagnosisCode: 'Z34.9',
          payload: {
            chiefComplaint: 'Routine Antenatal Booking Visit (20 weeks EGA)',
            subjective: 'Fetal movements perceived; no vaginal bleeding, headache, or blurred vision.',
            objective: 'BP 112/72 mmHg, SFH 20cm, FHR 146 bpm regular, urinalysis nil protein/glucose.',
            assessment: 'Normal singleton intrauterine pregnancy at 20 weeks gestation (Z34.9)',
            plan: 'Continue Ferrous Sulphate + Folic Acid, IPTp-SP dose 1, obstetric anomaly scan.',
            icd10Code: 'Z34.9',
            encounterType: 'OUTPATIENT',
          },
        },
        {
          key: 'anc-img-1',
          recordType: 'ImagingReport',
          scope: ConsentScope.IMAGING,
          daysBack: 95 + (idx % 10),
          payload: {
            modality: 'ULTRASOUND',
            bodySite: 'Pelvis / Obstetric',
            findings: 'Single live intrauterine fetus in cephalic presentation. Normal amniotic fluid index (13.4 cm). Anterior placenta, not low-lying.',
            impression: 'Normal third-trimester obstetric ultrasound; EFW 2.1 kg.',
          },
        },
        {
          key: 'anc-imm-1',
          recordType: 'Immunization',
          scope: ConsentScope.IMMUNIZATIONS,
          daysBack: 150 + (idx % 12),
          payload: {
            vaccineCode: 'TT2',
            vaccineName: 'Tetanus Toxoid (Dose 2)',
            doseNumber: 2,
            lotNumber: 'NG-TT-2025-09',
            site: 'Left deltoid',
            administeredAt: daysAgo(150 + (idx % 12)).toISOString().slice(0, 10),
          },
        },
      ];
    case 'PAEDIATRIC':
      return [
        {
          key: 'paed-imm-bcg',
          recordType: 'Immunization',
          scope: ConsentScope.IMMUNIZATIONS,
          daysBack: 760 + offset,
          payload: {
            vaccineCode: 'BCG',
            vaccineName: 'BCG (Bacillus Calmette-Guerin)',
            doseNumber: 1,
            lotNumber: 'NPI-BCG-2023-11',
            site: 'Left upper arm (intradermal)',
            administeredAt: daysAgo(760 + offset).toISOString().slice(0, 10),
          },
        },
        {
          key: 'paed-imm-penta3',
          recordType: 'Immunization',
          scope: ConsentScope.IMMUNIZATIONS,
          daysBack: 640 + offset,
          payload: {
            vaccineCode: 'PENTA3',
            vaccineName: 'Pentavalent (DTP-HepB-Hib) Dose 3',
            doseNumber: 3,
            lotNumber: 'NPI-PNT-2024-04',
            site: 'Anterolateral thigh',
            administeredAt: daysAgo(640 + offset).toISOString().slice(0, 10),
          },
        },
        {
          key: 'paed-imm-measles',
          recordType: 'Immunization',
          scope: ConsentScope.IMMUNIZATIONS,
          daysBack: 420 + offset,
          payload: {
            vaccineCode: 'MCV1',
            vaccineName: 'Measles Containing Vaccine (Dose 1)',
            doseNumber: 1,
            lotNumber: 'NPI-MCV-2024-18',
            site: 'Right upper arm',
            administeredAt: daysAgo(420 + offset).toISOString().slice(0, 10),
          },
        },
        {
          key: 'paed-vitals-1',
          recordType: 'VitalSigns',
          scope: ConsentScope.VITALS,
          daysBack: 35 + (idx % 10),
          payload: {
            systolicBp: 94,
            diastolicBp: 60,
            heartRate: 108,
            temperatureC: 36.8,
            respiratoryRate: 24,
            spo2: 99,
            weightKg: 14.2,
            heightCm: 94,
            bmi: 16.1,
          },
        },
      ];
  }
}

export interface DemoSeedSummary {
  facilities: number;
  staff: number;
  patients: number;
  clinicalRecords: number;
  consents: number;
  appointments: number;
  labOrders: number;
  drugStocks: number;
  breakGlassEvents: number;
  chainConnected: boolean;
  anchoredRecords: number;
}

export async function seedDemoDataset(prisma: PrismaClient): Promise<DemoSeedSummary> {
  const chainOnline = await isChainAvailable();
  const sharedPasswordHash = await hashPassword(DEMO_PASSWORD);

  // Clear any stale unconfirmed seed chain jobs so re-seeding stays clean
  await prisma.chainJob.deleteMany({
    where: { idempotencyKey: { startsWith: 'seed-' }, status: { not: 'CONFIRMED' } },
  });

  // 1. Facilities & Departments (idempotent upsert)
  const facilityMap = new Map<string, { id: string; identityId: string; code: string }>();
  const deptMap = new Map<string, string>(); // `${facCode}:${deptCode}` -> id

  for (const spec of FACILITIES) {
    const identityId = deriveFacilityId(spec.code);
    const facility = await prisma.facility.upsert({
      where: { code: spec.code },
      update: {
        name: spec.name,
        type: spec.type,
        address: spec.address,
        state: spec.state,
        phone: spec.phone,
        email: spec.email,
        status: FacilityStatus.ACTIVE,
      },
      create: {
        code: spec.code,
        name: spec.name,
        type: spec.type,
        address: spec.address,
        state: spec.state,
        phone: spec.phone,
        email: spec.email,
        identityId,
        status: FacilityStatus.ACTIVE,
      },
    });
    facilityMap.set(spec.code, {
      id: facility.id,
      identityId: facility.identityId,
      code: facility.code,
    });

    for (const dept of spec.departments) {
      const d = await prisma.department.upsert({
        where: { facilityId_code: { facilityId: facility.id, code: dept.code } },
        update: { name: dept.name },
        create: { facilityId: facility.id, code: dept.code, name: dept.name },
      });
      deptMap.set(`${spec.code}:${dept.code}`, d.id);
    }

    if (chainOnline) {
      const facWallet = ethers.Wallet.createRandom();
      await chainService.enqueueJob(
        'IDENTITY_CREATE',
        {
          identityId: facility.identityId,
          kind: 2, // FACILITY
          initialWallet: facWallet.address,
        },
        `seed-facility-identity:${facility.code}`,
      );
    }
  }

  // 2. Staff users, Practitioners, and Managed Wallets (idempotent)
  const staffMap = new Map<
    string,
    { userId: string; practitionerId?: string; identityId?: string; walletAddress: string }
  >();

  for (const spec of STAFF) {
    const fac = spec.facilityCode ? facilityMap.get(spec.facilityCode) : undefined;
    const deptId =
      spec.facilityCode && spec.deptCode
        ? deptMap.get(`${spec.facilityCode}:${spec.deptCode}`)
        : undefined;

    const existingUser = await prisma.user.findUnique({ where: { email: spec.email } });
    const totpSecret = authenticator.generateSecret();
    const mfaEnc = JSON.stringify(encryptSecret(totpSecret));
    const backupHashes = ['DEMO-BACKUP-01', 'DEMO-BACKUP-02'].map((c) => sha256Hex(c));

    const user =
      existingUser ??
      (await prisma.user.create({
        data: {
          email: spec.email,
          phone: spec.phone,
          passwordHash: sharedPasswordHash,
          firstName: spec.firstName,
          lastName: spec.lastName,
          role: spec.role,
          status: UserStatus.ACTIVE,
          facilityId: fac?.id ?? null,
          departmentId: deptId ?? null,
          mfaEnabled: true,
          mfaSecretEnc: mfaEnc,
          mfaBackupCodesHash: backupHashes,
          emailVerifiedAt: new Date(),
        },
      }));

    let practitionerId: string | undefined;
    let identityId: string | undefined;

    if (spec.practitioner && fac) {
      identityId = derivePractitionerId(
        `${spec.practitioner.regulator}:${spec.practitioner.licenceNumber}`,
      );
      const practitioner = await prisma.practitioner.upsert({
        where: { userId: user.id },
        update: {
          identityId,
          specialty: spec.practitioner.specialty,
          facilityId: fac.id,
          departmentId: deptId ?? null,
          verifiedStatus: ProviderStatus.ACTIVE,
        },
        create: {
          userId: user.id,
          identityId,
          regulator: spec.practitioner.regulator,
          licenceNumber: spec.practitioner.licenceNumber,
          specialty: spec.practitioner.specialty,
          facilityId: fac.id,
          departmentId: deptId ?? null,
          verifiedStatus: ProviderStatus.ACTIVE,
          verifiedAt: new Date(),
        },
      });
      practitionerId = practitioner.id;
    }

    let managedWallet = await prisma.wallet.findFirst({
      where: { userId: user.id, type: WalletType.SYSTEM_MANAGED, status: WalletStatus.ACTIVE },
    });
    if (!managedWallet) {
      const provisioned = await provisionManagedWallet({
        userId: user.id,
        identityId: identityId ?? null,
        isPrimary: true,
        label: `${spec.role} Managed Wallet`,
      });
      managedWallet = await prisma.wallet.findUniqueOrThrow({ where: { id: provisioned.id } });
    } else if (identityId && managedWallet.identityId !== identityId) {
      managedWallet = await prisma.wallet.update({
        where: { id: managedWallet.id },
        data: { identityId },
      });
    }

    if (chainOnline && identityId && spec.practitioner && fac) {
      const idTag = identityId.slice(0, 14);
      await chainService.enqueueJob(
        'IDENTITY_CREATE',
        {
          walletId: managedWallet.id,
          identityId,
          kind: 1, // PRACTITIONER
          initialWallet: managedWallet.address,
        },
        `seed-prac-identity:${spec.email}:${idTag}`,
      );
      await chainService.enqueueJob(
        'PROVIDER_REGISTER',
        {
          identityId,
          licenceHash: ethers.keccak256(
            ethers.toUtf8Bytes(`${spec.practitioner.regulator}:${spec.practitioner.licenceNumber}`),
          ),
          roleType: ethers.keccak256(ethers.toUtf8Bytes(spec.role)),
          facilityIdentityId: fac.identityId,
        },
        `seed-prac-reg:${spec.email}:${idTag}`,
      );
      await chainService.enqueueJob(
        'PROVIDER_VERIFY',
        { identityId },
        `seed-prac-verify:${spec.email}:${idTag}`,
      );
    }

    staffMap.set(spec.email, {
      userId: user.id,
      practitionerId,
      identityId,
      walletAddress: managedWallet.address,
    });
  }

  if (chainOnline) {
    console.log('  [seed] Processing facility & practitioner chain jobs...');
    await chainService.processPendingJobs(40);
  }
  console.log('  [seed] Seeding 60 synthetic Nigerian patients...');

  const luth = facilityMap.get('LUTH-NG');
  const eko = facilityMap.get('EKO-CLN');
  const pcl = facilityMap.get('PCL-LAB');
  const docLuth = staffMap.get('doctor.luth@demo.vitaledger.org');
  const docEko = staffMap.get('doctor.eko@demo.vitaledger.org');
  const lab1 = staffMap.get('lab1.luth@demo.vitaledger.org');
  const lab2 = staffMap.get('lab2.pcl@demo.vitaledger.org');
  const pharm = staffMap.get('pharmacist.luth@demo.vitaledger.org');

  if (!luth || !eko || !pcl || !docLuth?.practitionerId || !docEko?.practitionerId || !lab1?.practitionerId || !lab2?.practitionerId || !pharm?.practitionerId) {
    throw new Error('Failed to initialize core facilities and demo staff');
  }

  // 3. 60 Synthetic Nigerian Patients + 2–4 Years of Encrypted Clinical History
  let totalRecordsCreatedOrPresent = 0;
  let totalAnchored = 0;
  const seededPatients: {
    index: number;
    userId: string;
    patientId: string;
    identityId: string;
    healthId: string;
    managedWalletId: string;
    managedWalletAddress: string;
  }[] = [];

  for (let i = 0; i < SYNTHETIC_PATIENTS.length; i++) {
    const spec = SYNTHETIC_PATIENTS[i];
    if (!spec) continue;
    const idx1 = i + 1;
    const pad = String(idx1).padStart(2, '0');
    const email = `patient${pad}@demo.vitaledger.org`;
    const phone = `+234803555${String(1000 + idx1)}`;
    const healthId = deterministicHealthId(idx1);
    const identityId = derivePatientId(healthId);
    const homeFacility = idx1 % 3 === 0 ? eko : luth;

    let user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      const mfaEnabled = idx1 <= 3;
      const totpSecret = authenticator.generateSecret();
      user = await prisma.user.create({
        data: {
          email,
          phone,
          passwordHash: sharedPasswordHash,
          firstName: spec.firstName,
          lastName: spec.lastName,
          role: Role.PATIENT,
          status: UserStatus.ACTIVE,
          facilityId: homeFacility.id,
          mfaEnabled,
          mfaSecretEnc: mfaEnabled ? JSON.stringify(encryptSecret(totpSecret)) : null,
          mfaBackupCodesHash: mfaEnabled ? [sha256Hex('DEMO-PAT-BACKUP')] : undefined,
          emailVerifiedAt: new Date(),
        },
      });
    }

    let patient = await prisma.patient.findUnique({ where: { healthId } });
    if (!patient) {
      const dek = await createPatientDek();
      const dob = new Date(Date.UTC(spec.birthYear, (idx1 * 3) % 12, ((idx1 * 5) % 26) + 1));
      const pii = encryptPiiBundle(dek, {
        firstName: spec.firstName,
        lastName: spec.lastName,
        phone,
        email,
        address: `${String(10 + idx1)} Bode Thomas Street, ${spec.city}`,
        nextOfKin: {
          name: `${spec.lastName} Family Contact`,
          relationship: 'Sibling',
          phone: `+234805777${String(1000 + idx1)}`,
        },
      });

      const emergencyTokenHash =
        idx1 <= 3 ? sha256Hex(`demo-emergency-token-patient-${pad}`) : null;

      patient = await prisma.patient.create({
        data: {
          userId: user.id,
          healthId,
          identityId,
          facilityId: homeFacility.id,
          firstNameEnc: pii.firstNameEnc,
          lastNameEnc: pii.lastNameEnc,
          phoneEnc: pii.phoneEnc,
          emailEnc: pii.emailEnc,
          addressEnc: pii.addressEnc,
          nextOfKinEnc: pii.nextOfKinEnc,
          piiIv: pii.piiIv,
          piiAuthTag: pii.piiAuthTag,
          piiDekId: dek.id,
          dob,
          sex: spec.sex,
          bloodGroup: spec.bloodGroup,
          genotype: spec.genotype,
          phoneHash: computePhoneHash(phone),
          insurance: {
            provider: idx1 % 2 === 0 ? 'Hygeia HMO' : 'NHIA Standard',
            policyNumber: `NG-HMO-${String(202400 + idx1)}`,
            plan: idx1 % 2 === 0 ? 'Gold Family' : 'National Basic',
          },
          emergencyProfile: {
            enabled: idx1 <= 3,
            includeBloodGroup: true,
            includeGenotype: true,
            includeAllergies: true,
            includeChronicConditions: true,
            emergencyContact: {
              name: `${spec.lastName} Family Contact`,
              relationship: 'Sibling',
              phone: `+234805777${String(1000 + idx1)}`,
            },
          },
          emergencyTokenHash,
          status: PatientStatus.ACTIVE,
        },
      });

      await prisma.keyVaultEntry.update({
        where: { id: dek.id },
        data: { patientId: patient.id },
      });
    }

    let managedWallet = await prisma.wallet.findFirst({
      where: { userId: user.id, type: WalletType.SYSTEM_MANAGED, status: WalletStatus.ACTIVE },
    });
    if (!managedWallet) {
      const w = await provisionManagedWallet({
        userId: user.id,
        identityId: patient.identityId,
        isPrimary: true,
        label: 'Primary Managed Wallet',
      });
      managedWallet = await prisma.wallet.findUniqueOrThrow({ where: { id: w.id } });
    }

    // Register primary demo patients (#1-#10) on the local Hardhat chain when available
    if (chainOnline && idx1 <= 10) {
      const contracts = chainService.getContracts(chainService.getProvider());
      let existsOnChain = false;
      if (contracts) {
        try {
          const info = (await contracts.identityRegistry.getFunction('identities')(
            patient.identityId,
          )) as { exists?: boolean; 0?: boolean };
          existsOnChain = Boolean(info.exists ?? info[0]);
        } catch {
          existsOnChain = false;
        }
      }
      if (!existsOnChain) {
        await chainService.enqueueJob(
          'PATIENT_REGISTER',
          {
            walletId: managedWallet.id,
            identityId: patient.identityId,
            initialWallet: managedWallet.address,
          },
          `seed-pat-reg-v2:${healthId}`,
        );
      }
    }

    // Showcase multi-wallet: link a SECOND (external, Hardhat Account #5) wallet to Patient #1
    if (idx1 === 1) {
      const extAddrLower = DEMO_PATIENT1_EXTERNAL_WALLET.toLowerCase();
      const existingExt = await prisma.wallet.findFirst({
        where: {
          identityId: patient.identityId,
          addressLower: extAddrLower,
          status: WalletStatus.ACTIVE,
        },
      });
      let extWalletId = existingExt?.id;
      if (!existingExt) {
        const createdExt = await prisma.wallet.create({
          data: {
            userId: user.id,
            identityId: patient.identityId,
            address: DEMO_PATIENT1_EXTERNAL_WALLET,
            addressLower: extAddrLower,
            type: WalletType.EXTERNAL,
            status: WalletStatus.ACTIVE,
            isPrimary: false,
            label: 'External Hardhat Demo Wallet #5',
            chainId: env.CHAIN_ID,
            linkedAt: daysAgo(14),
            verifiedAt: daysAgo(14),
          },
        });
        extWalletId = createdExt.id;
      }

      if (chainOnline && extWalletId) {
        await chainService.processPendingJobs(10);
        const addresses = chainService.getAddresses();
        const contracts = chainService.getContracts(chainService.getProvider());
        if (addresses && contracts) {
          const alreadyLinkedOnChain = (await contracts.identityRegistry.getFunction('isWalletOf')(
            patient.identityId,
            DEMO_PATIENT1_EXTERNAL_WALLET,
          )) as boolean;
          if (!alreadyLinkedOnChain) {
            const nonce = (await contracts.identityRegistry.getFunction('nonces')(
              patient.identityId,
            )) as bigint;
            const deadline = Math.floor(Date.now() / 1000) + 600;
            const extSigner = new ethers.Wallet(DEMO_PATIENT1_EXTERNAL_KEY);
            const sig = await extSigner.signTypedData(
              buildEip712Domain(env.CHAIN_ID, addresses.IdentityRegistry),
              { LinkWallet: LINK_WALLET_TYPES.LinkWallet.map((f) => ({ ...f })) },
              {
                identityId: patient.identityId,
                wallet: DEMO_PATIENT1_EXTERNAL_WALLET,
                nonce: nonce.toString(),
                deadline,
              },
            );
            await chainService.enqueueJob(
              'WALLET_LINK_BY_RELAYER',
              {
                walletId: extWalletId,
                identityId: patient.identityId,
                newWallet: DEMO_PATIENT1_EXTERNAL_WALLET,
                deadline,
                signature: sig,
              },
              `seed-pat1-ext-wallet-v2:${extAddrLower}`,
            );
          }
        }
      }
    }

    // Seed 2–4 year encrypted clinical history (idempotent & batched for fast remote DB seeding)
    const blueprints = buildClinicalHistory(spec.profile, idx1);
    const author = idx1 % 3 === 0 ? docEko : docLuth;
    const recFacility = idx1 % 3 === 0 ? eko : luth;

    const existingRecs = await prisma.clinicalRecord.findMany({
      where: { patientId: patient.id, version: 1 },
      select: {
        id: true,
        chainRecordId: true,
        contentHash: true,
        prevHash: true,
        version: true,
        recordType: true,
        anchorStatus: true,
      },
    });
    const existingByChainId = new Map(existingRecs.map((r) => [r.chainRecordId, r]));

    const missingBlueprints = blueprints.filter((bp) => {
      const cid = ethers.keccak256(ethers.toUtf8Bytes(`seed-rec:${healthId}:${bp.key}`));
      return !existingByChainId.has(cid);
    });

    if (missingBlueprints.length > 0) {
      let patientDek = await prisma.keyVaultEntry.findUnique({
        where: { id: patient.piiDekId },
      });
      if (!patientDek) {
        patientDek = await createPatientDek(patient.id);
      } else if (!patientDek.patientId) {
        patientDek = await prisma.keyVaultEntry.update({
          where: { id: patientDek.id },
          data: { patientId: patient.id },
        });
      }
      const recordsToCreate: {
        id: string;
        chainRecordId: string;
        patientId: string;
        facilityId: string;
        authorId: string;
        recordType: string;
        scope: number;
        ciphertext: string;
        iv: string;
        authTag: string;
        dekId: string;
        version: number;
        prevHash: string;
        contentHash: string;
        anchorStatus: AnchorStatus;
        anchoredByIdentityId: string | null;
        signerAddress: string;
        encounterStatus: string | null;
        signedAt: Date | null;
        status: RecordStatus;
        createdAt: Date;
      }[] = [];
      const analyticsToCreate: {
        facilityId: string;
        eventType: string;
        diagnosisCode: string;
        ageBand: string;
        sex: Sex;
        occurredAt: Date;
      }[] = [];

      for (const bp of missingBlueprints) {
        const chainRecordId = ethers.keccak256(ethers.toUtf8Bytes(`seed-rec:${healthId}:${bp.key}`));
        const encrypted = await encryptRecord(patient.id, bp.payload, patientDek);
        const createdAt = daysAgo(bp.daysBack);
        const recId = crypto.randomUUID();

        recordsToCreate.push({
          id: recId,
          chainRecordId,
          patientId: patient.id,
          facilityId: recFacility.id,
          authorId: author.userId,
          recordType: bp.recordType,
          scope: bp.scope,
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          dekId: encrypted.dekId,
          version: 1,
          prevHash: ethers.ZeroHash,
          contentHash: encrypted.contentHash,
          anchorStatus: AnchorStatus.PENDING,
          anchoredByIdentityId: author.identityId ?? null,
          signerAddress: author.walletAddress,
          encounterStatus: bp.recordType === 'Encounter' ? 'SIGNED' : null,
          signedAt: bp.recordType === 'Encounter' ? createdAt : null,
          status: RecordStatus.ACTIVE,
          createdAt,
        });

        analyticsToCreate.push({
          facilityId: recFacility.id,
          eventType: `RECORD_${bp.recordType.toUpperCase()}`,
          diagnosisCode: bp.diagnosisCode ?? bp.recordType,
          ageBand: computeAgeBand(spec.birthYear),
          sex: spec.sex,
          occurredAt: createdAt,
        });

        existingByChainId.set(chainRecordId, {
          id: recId,
          chainRecordId,
          contentHash: encrypted.contentHash,
          prevHash: ethers.ZeroHash,
          version: 1,
          recordType: bp.recordType,
          anchorStatus: AnchorStatus.PENDING,
        });
      }

      await prisma.clinicalRecord.createMany({ data: recordsToCreate, skipDuplicates: true });
      await prisma.analyticsEvent.createMany({ data: analyticsToCreate });
    }

    totalRecordsCreatedOrPresent += blueprints.length;

    // Anchor records on-chain for demo patients #1-#3 so UI shows verified green badges + real tx hashes
    if (chainOnline && idx1 <= 3 && author.identityId) {
      for (const bp of blueprints) {
        const chainRecordId = ethers.keccak256(ethers.toUtf8Bytes(`seed-rec:${healthId}:${bp.key}`));
        const rec = existingByChainId.get(chainRecordId);
        if (rec && rec.anchorStatus !== AnchorStatus.ANCHORED) {
          await chainService.enqueueJob(
            'RECORD_ANCHOR',
            {
              clinicalRecordDbId: rec.id,
              recordId: rec.chainRecordId,
              patientIdentityId: patient.identityId,
              authorIdentityId: author.identityId,
              contentHash: rec.contentHash,
              prevHash: rec.prevHash,
              version: rec.version,
              recordType: ethers.keccak256(ethers.toUtf8Bytes(rec.recordType)),
              storageRefHash: ethers.ZeroHash,
            },
            `seed-anchor-v3:${chainRecordId}`,
          );
        }
      }
    }

    seededPatients.push({
      index: idx1,
      userId: user.id,
      patientId: patient.id,
      identityId: patient.identityId,
      healthId: patient.healthId,
      managedWalletId: managedWallet.id,
      managedWalletAddress: managedWallet.address,
    });
    if (idx1 === 1 || idx1 % 10 === 0) {
      console.log(`  [seed] Processed patient ${String(idx1)}/${String(SYNTHETIC_PATIENTS.length)}`);
    }
  }

  if (chainOnline) {
    console.log('  [seed] Processing patient & clinical record anchor jobs...');
    await chainService.processPendingJobs(60);
    totalAnchored = await prisma.clinicalRecord.count({
      where: { anchorStatus: AnchorStatus.ANCHORED },
    });
  }
  console.log('  [seed] Seeding consents, break-glass, appointments, labs & pharmacy stock...');

  const pat1 = seededPatients[0];
  const pat2 = seededPatients[1];
  const pat3 = seededPatients[2];
  const pat4 = seededPatients[3];
  const pat5 = seededPatients[4];

  if (!pat1 || !pat2 || !pat3 || !pat4 || !pat5) {
    throw new Error('Expected at least 5 seeded patients');
  }

  // 4. Consents: Active, Expired, Revoked + Pending ConsentRequest
  const allClinicalScope =
    ConsentScope.DEMOGRAPHICS |
    ConsentScope.NOTES |
    ConsentScope.VITALS |
    ConsentScope.LAB |
    ConsentScope.MEDICATIONS |
    ConsentScope.ALLERGIES |
    ConsentScope.DIAGNOSES |
    ConsentScope.IMMUNIZATIONS |
    ConsentScope.IMAGING;

  const consentSpecs: {
    patient: (typeof seededPatients)[number];
    granteeIdentityId: string;
    granteeType: 'PRACTITIONER' | 'FACILITY';
    facilityId?: string;
    practitionerId?: string;
    scopeMask: number;
    purpose: string;
    expiresAt: Date;
    revokedAt: Date | null;
    signerAddress: string;
  }[] = [
    // Active consent: Patient #1 -> Dr. Emeka Okafor (LUTH)
    {
      patient: pat1,
      granteeIdentityId: docLuth.identityId ?? '',
      granteeType: 'PRACTITIONER',
      facilityId: luth.id,
      practitionerId: docLuth.practitionerId,
      scopeMask: allClinicalScope,
      purpose: 'Ongoing hypertension management and primary care follow-up',
      expiresAt: daysFromNow(180),
      revokedAt: null,
      signerAddress: pat1.managedWalletAddress,
    },
    // Active consent: Patient #1 -> LUTH Facility (signed by external wallet #5!)
    {
      patient: pat1,
      granteeIdentityId: luth.identityId,
      granteeType: 'FACILITY',
      facilityId: luth.id,
      scopeMask: ConsentScope.VITALS | ConsentScope.LAB | ConsentScope.MEDICATIONS | ConsentScope.ALLERGIES,
      purpose: 'Facility laboratory and pharmacy coordination',
      expiresAt: daysFromNow(90),
      revokedAt: null,
      signerAddress: DEMO_PATIENT1_EXTERNAL_WALLET,
    },
    // Expired consent: Patient #1 -> Dr. Folake Balogun (Eko Clinic)
    {
      patient: pat1,
      granteeIdentityId: docEko.identityId ?? '',
      granteeType: 'PRACTITIONER',
      facilityId: eko.id,
      practitionerId: docEko.practitionerId,
      scopeMask: ConsentScope.NOTES | ConsentScope.VITALS,
      purpose: 'Second-opinion consultation (expired)',
      expiresAt: daysAgo(15),
      revokedAt: null,
      signerAddress: pat1.managedWalletAddress,
    },
    // Active consent: Patient #2 -> Dr. Emeka Okafor
    {
      patient: pat2,
      granteeIdentityId: docLuth.identityId ?? '',
      granteeType: 'PRACTITIONER',
      facilityId: luth.id,
      practitionerId: docLuth.practitionerId,
      scopeMask: allClinicalScope,
      purpose: 'Type 2 diabetes routine care',
      expiresAt: daysFromNow(120),
      revokedAt: null,
      signerAddress: pat2.managedWalletAddress,
    },
    // Revoked consent: Patient #2 -> Dr. Folake Balogun
    {
      patient: pat2,
      granteeIdentityId: docEko.identityId ?? '',
      granteeType: 'PRACTITIONER',
      facilityId: eko.id,
      practitionerId: docEko.practitionerId,
      scopeMask: ConsentScope.LAB | ConsentScope.MEDICATIONS,
      purpose: 'External consultation (revoked by patient)',
      expiresAt: daysFromNow(60),
      revokedAt: daysAgo(5),
      signerAddress: pat2.managedWalletAddress,
    },
    // Active consents for Patients #4..#12 -> Dr. Emeka Okafor
    ...seededPatients.slice(3, 12).map((pat) => ({
      patient: pat,
      granteeIdentityId: docLuth.identityId ?? '',
      granteeType: 'PRACTITIONER' as const,
      facilityId: luth.id,
      practitionerId: docLuth.practitionerId,
      scopeMask: allClinicalScope,
      purpose: 'Routine longitudinal clinical care at LUTH',
      expiresAt: daysFromNow(150),
      revokedAt: null,
      signerAddress: pat.managedWalletAddress,
    })),
    // Expired consents for Patients #13..#15
    ...seededPatients.slice(12, 15).map((pat) => ({
      patient: pat,
      granteeIdentityId: docEko.identityId ?? '',
      granteeType: 'PRACTITIONER' as const,
      facilityId: eko.id,
      practitionerId: docEko.practitionerId,
      scopeMask: ConsentScope.NOTES | ConsentScope.LAB,
      purpose: 'Short-term specialist referral (expired)',
      expiresAt: daysAgo(20),
      revokedAt: null,
      signerAddress: pat.managedWalletAddress,
    })),
    // Revoked consents for Patients #16..#18
    ...seededPatients.slice(15, 18).map((pat) => ({
      patient: pat,
      granteeIdentityId: docEko.identityId ?? '',
      granteeType: 'PRACTITIONER' as const,
      facilityId: eko.id,
      practitionerId: docEko.practitionerId,
      scopeMask: ConsentScope.NOTES | ConsentScope.MEDICATIONS,
      purpose: 'Prior outpatient clinic visit (revoked)',
      expiresAt: daysFromNow(45),
      revokedAt: daysAgo(8),
      signerAddress: pat.managedWalletAddress,
    })),
  ];

  for (const cs of consentSpecs) {
    const purposeHash = ethers.keccak256(ethers.toUtf8Bytes(cs.purpose));
    await prisma.consentCache.upsert({
      where: {
        patientIdentityId_granteeIdentityId: {
          patientIdentityId: cs.patient.identityId,
          granteeIdentityId: cs.granteeIdentityId,
        },
      },
      update: {
        scopeMask: cs.scopeMask,
        expiresAt: cs.expiresAt,
        revokedAt: cs.revokedAt,
        grantedBySigner: cs.signerAddress,
      },
      create: {
        patientId: cs.patient.patientId,
        patientIdentityId: cs.patient.identityId,
        granteeIdentityId: cs.granteeIdentityId,
        granteeType: cs.granteeType,
        facilityId: cs.facilityId ?? null,
        practitionerId: cs.practitionerId ?? null,
        scopeMask: cs.scopeMask,
        purposeHash,
        expiresAt: cs.expiresAt,
        revokedAt: cs.revokedAt,
        grantedBySigner: cs.signerAddress,
      },
    });
  }

  // Pending consent request for Patient #1 from Dr. Folake Balogun
  const pendingReqPurpose = 'Pre-operative cardiology clearance consultation at Eko Specialist Clinic';
  const existingReq = await prisma.consentRequest.findFirst({
    where: {
      patientId: pat1.patientId,
      requesterUserId: docEko.userId,
      status: ConsentRequestStatus.PENDING,
    },
  });
  if (!existingReq) {
    await prisma.consentRequest.create({
      data: {
        patientId: pat1.patientId,
        requesterIdentityId: docEko.identityId ?? '',
        requesterUserId: docEko.userId,
        facilityId: eko.id,
        scopeMask: ConsentScope.VITALS | ConsentScope.LAB | ConsentScope.DIAGNOSES | ConsentScope.MEDICATIONS,
        purpose: pendingReqPurpose,
        purposeHash: ethers.keccak256(ethers.toUtf8Bytes(pendingReqPurpose)),
        status: ConsentRequestStatus.PENDING,
        expiresAt: daysFromNow(7),
      },
    });
  }

  // 5. Break-Glass Event (Patient #3 — Sickle Cell patient with NO active consent to Dr. Emeka)
  const existingBg = await prisma.breakGlassEvent.findFirst({
    where: { patientId: pat3.patientId, actorId: docLuth.userId },
  });
  if (!existingBg) {
    const bgReasonCategory = 'EMERGENCY_LIFE_THREATENING';
    const bgJustification =
      'Patient arrived at LUTH Accident & Emergency in acute vaso-occlusive pain crisis; immediate review of genotype, steady-state Hb, and drug allergies required.';
    await prisma.breakGlassEvent.create({
      data: {
        patientId: pat3.patientId,
        patientIdentityId: pat3.identityId,
        actorId: docLuth.userId,
        actorIdentityId: docLuth.identityId ?? '',
        facilityId: luth.id,
        reasonCategory: bgReasonCategory,
        justification: bgJustification,
        justificationHash: ethers.keccak256(
          ethers.toUtf8Bytes(`${bgReasonCategory}:${bgJustification}`),
        ),
        expiresAt: daysAgo(1),
        signerAddress: docLuth.walletAddress,
        reviewStatus: BreakGlassReviewStatus.PENDING_REVIEW,
      },
    });
  }

  // 6. Appointments & Queue Entries (idempotent check by patient + reason)
  const genMedDeptId = deptMap.get('LUTH-NG:GEN-MED') ?? null;
  const familyDeptId = deptMap.get('EKO-CLN:FAMILY') ?? null;

  const today = new Date();
  const makeSlot = (dayOffset: number, hourUtc: number) =>
    new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + dayOffset, hourUtc, 0, 0),
    );

  const apptSpecs = [
    {
      patientId: pat1.patientId,
      practitionerId: docLuth.practitionerId,
      facilityId: luth.id,
      departmentId: genMedDeptId,
      scheduledAt: makeSlot(0, 9),
      reason: 'Quarterly Hypertension & BP Review',
      status: AppointmentStatus.CHECKED_IN,
    },
    {
      patientId: pat2.patientId,
      practitionerId: docLuth.practitionerId,
      facilityId: luth.id,
      departmentId: genMedDeptId,
      scheduledAt: makeSlot(0, 10),
      reason: 'HbA1c Follow-Up & Metformin Refill',
      status: AppointmentStatus.SCHEDULED,
    },
    {
      patientId: pat4.patientId,
      practitionerId: docLuth.practitionerId,
      facilityId: luth.id,
      departmentId: genMedDeptId,
      scheduledAt: makeSlot(0, 11),
      reason: 'Post-Malaria Recovery Check',
      status: AppointmentStatus.SCHEDULED,
    },
    {
      patientId: pat1.patientId,
      practitionerId: docEko.practitionerId,
      facilityId: eko.id,
      departmentId: familyDeptId,
      scheduledAt: makeSlot(5, 14),
      reason: 'Cardiology Lifestyle Review',
      status: AppointmentStatus.SCHEDULED,
    },
    {
      patientId: pat5.patientId,
      practitionerId: docLuth.practitionerId,
      facilityId: luth.id,
      departmentId: deptMap.get('LUTH-NG:OBGYN') ?? null,
      scheduledAt: makeSlot(2, 10),
      reason: 'Antenatal 32-Week Routine Visit',
      status: AppointmentStatus.SCHEDULED,
    },
  ];

  let firstApptId: string | null = null;
  for (const a of apptSpecs) {
    const existing = await prisma.appointment.findFirst({
      where: { patientId: a.patientId, reason: a.reason },
    });
    const appt = existing ?? (await prisma.appointment.create({ data: a }));
    if (!firstApptId) firstApptId = appt.id;
  }

  // Queue entry for Patient #1 today
  const existingQueue = await prisma.queueEntry.findFirst({
    where: { facilityId: luth.id, ticketNumber: 'A-001' },
  });
  if (!existingQueue) {
    await prisma.queueEntry.create({
      data: {
        facilityId: luth.id,
        departmentId: genMedDeptId,
        patientId: pat1.patientId,
        appointmentId: firstApptId,
        ticketNumber: 'A-001',
        priority: QueuePriority.NORMAL,
        status: QueueStatus.WAITING,
      },
    });
  }

  // 7. Lab Orders (with Abnormal & Critical Values + Open Worklist)
  const labSpecs = [
    {
      patientId: pat1.patientId,
      facilityId: luth.id,
      orderedById: docLuth.practitionerId,
      performedById: lab1.practitionerId,
      verifiedById: lab2.practitionerId,
      testCode: '2823-3',
      testName: 'Serum Potassium (Electrolytes)',
      specimenType: 'Venous Blood (Lithium Heparin)',
      specimenId: 'SPEC-LUTH-2026-001',
      priority: QueuePriority.URGENT,
      status: LabOrderStatus.COMPLETED,
      abnormalFlag: true,
      criticalFlag: true,
      collectedAt: daysAgo(2),
      receivedAt: daysAgo(2),
      verifiedAt: daysAgo(1),
      publishedAt: daysAgo(1),
      completedAt: daysAgo(1),
    },
    {
      patientId: pat2.patientId,
      facilityId: luth.id,
      orderedById: docLuth.practitionerId,
      performedById: lab1.practitionerId,
      verifiedById: lab2.practitionerId,
      testCode: '4548-4',
      testName: 'Hemoglobin A1c (HbA1c)',
      specimenType: 'EDTA Whole Blood',
      specimenId: 'SPEC-LUTH-2026-002',
      priority: QueuePriority.NORMAL,
      status: LabOrderStatus.COMPLETED,
      abnormalFlag: true,
      criticalFlag: false,
      collectedAt: daysAgo(5),
      receivedAt: daysAgo(5),
      verifiedAt: daysAgo(4),
      publishedAt: daysAgo(4),
      completedAt: daysAgo(4),
    },
    {
      patientId: pat4.patientId,
      facilityId: luth.id,
      orderedById: docLuth.practitionerId,
      performedById: null,
      verifiedById: null,
      testCode: '32700-7',
      testName: 'Malaria Parasite Microscopy & RDT',
      specimenType: 'Capillary / EDTA Blood',
      specimenId: 'SPEC-LUTH-2026-003',
      priority: QueuePriority.URGENT,
      status: LabOrderStatus.SAMPLE_COLLECTED,
      abnormalFlag: false,
      criticalFlag: false,
      collectedAt: daysAgo(0),
      receivedAt: null,
      verifiedAt: null,
      publishedAt: null,
      completedAt: null,
    },
    {
      patientId: pat1.patientId,
      facilityId: pcl.id,
      orderedById: docEko.practitionerId,
      performedById: null,
      verifiedById: null,
      testCode: '2093-3',
      testName: 'Fasting Lipid Profile',
      specimenType: 'Serum (SST)',
      specimenId: 'SPEC-PCL-2026-004',
      priority: QueuePriority.NORMAL,
      status: LabOrderStatus.ORDERED,
      abnormalFlag: false,
      criticalFlag: false,
      collectedAt: null,
      receivedAt: null,
      verifiedAt: null,
      publishedAt: null,
      completedAt: null,
    },
  ];

  for (const lo of labSpecs) {
    const existing = await prisma.labOrder.findFirst({
      where: { specimenId: lo.specimenId },
    });
    if (!existing) {
      await prisma.labOrder.create({ data: lo });
    }
  }

  // 8. Pharmacy Drug Stock (including low-stock & soon-expiring alerts) & Dispenses
  const stockSpecs = [
    {
      facilityId: luth.id,
      sku: 'NG-ACT-80480',
      drugName: 'Coartem (Artemether/Lumefantrine) 80/480mg',
      genericName: 'Artemether/Lumefantrine',
      batchNumber: 'BCH-ACT-2026A',
      quantity: 140,
      unit: 'packs',
      reorderLevel: 30,
      expiryDate: daysFromNow(360),
    },
    {
      facilityId: luth.id,
      sku: 'NG-AML-10',
      drugName: 'Amlodipine 10mg Tablet',
      genericName: 'Amlodipine',
      batchNumber: 'BCH-AML-2026B',
      quantity: 220,
      unit: 'tablets',
      reorderLevel: 50,
      expiryDate: daysFromNow(420),
    },
    {
      facilityId: luth.id,
      sku: 'NG-MET-500',
      drugName: 'Metformin 500mg Tablet',
      genericName: 'Metformin',
      batchNumber: 'BCH-MET-2026C',
      quantity: 185,
      unit: 'tablets',
      reorderLevel: 40,
      expiryDate: daysFromNow(300),
    },
    {
      facilityId: luth.id,
      sku: 'NG-HYD-500',
      drugName: 'Hydroxyurea 500mg Capsule',
      genericName: 'Hydroxyurea',
      batchNumber: 'BCH-HYD-LOW01',
      quantity: 6, // Intentionally below reorderLevel for Pharmacy Low Stock alert
      unit: 'packs',
      reorderLevel: 20,
      expiryDate: daysFromNow(240),
    },
    {
      facilityId: luth.id,
      sku: 'NG-PCM-500',
      drugName: 'Paracetamol 500mg Tablet',
      genericName: 'Paracetamol',
      batchNumber: 'BCH-PCM-EXP01',
      quantity: 45,
      unit: 'packs',
      reorderLevel: 15,
      expiryDate: daysFromNow(18), // Intentionally expiring soon (< 30d)
    },
    {
      facilityId: eko.id,
      sku: 'NG-LIS-10',
      drugName: 'Lisinopril 10mg Tablet',
      genericName: 'Lisinopril',
      batchNumber: 'BCH-LIS-2026E',
      quantity: 95,
      unit: 'tablets',
      reorderLevel: 25,
      expiryDate: daysFromNow(380),
    },
  ];

  let amlodipineStockId: string | null = null;
  for (const s of stockSpecs) {
    const row = await prisma.drugStock.upsert({
      where: {
        facilityId_sku_batchNumber: {
          facilityId: s.facilityId,
          sku: s.sku,
          batchNumber: s.batchNumber,
        },
      },
      update: { quantity: s.quantity, expiryDate: s.expiryDate },
      create: s,
    });
    if (s.sku === 'NG-AML-10') amlodipineStockId = row.id;
  }

  if (amlodipineStockId) {
    const existingDispense = await prisma.dispense.findFirst({
      where: { patientId: pat1.patientId, drugStockId: amlodipineStockId },
    });
    if (!existingDispense) {
      await prisma.dispense.create({
        data: {
          facilityId: luth.id,
          patientId: pat1.patientId,
          drugStockId: amlodipineStockId,
          prescribedById: docLuth.practitionerId,
          dispensedById: pharm.practitionerId,
          quantity: 30,
          status: DispenseStatus.DISPENSED,
          dispensedAt: daysAgo(10),
        },
      });
    }
  }

  // 9. Seed sample AccessLogs + Merkle AuditBatch (idempotent)
  const existingLogsCount = await prisma.accessLog.count({
    where: { patientId: pat1.patientId },
  });
  if (existingLogsCount === 0) {
    await prisma.accessLog.createMany({
      data: [
        {
          actorId: docLuth.userId,
          actorIdentityId: docLuth.identityId ?? null,
          patientId: pat1.patientId,
          action: 'RECORD_READ',
          outcome: 'ALLOWED',
          signerAddress: docLuth.walletAddress,
          details: { source: 'seed', scope: 'VITALS,CONDITIONS,MEDICATIONS' },
          createdAt: daysAgo(3),
        },
        {
          actorId: lab1.userId,
          actorIdentityId: lab1.identityId ?? null,
          patientId: pat1.patientId,
          action: 'LAB_RESULT_PUBLISHED',
          outcome: 'ALLOWED',
          signerAddress: lab1.walletAddress,
          details: { source: 'seed', specimenId: 'SPEC-LUTH-2026-001', critical: true },
          createdAt: daysAgo(1),
        },
        {
          actorId: docLuth.userId,
          actorIdentityId: docLuth.identityId ?? null,
          patientId: pat3.patientId,
          action: 'BREAK_GLASS_INVOKED',
          outcome: 'EMERGENCY',
          signerAddress: docLuth.walletAddress,
          details: { source: 'seed', reasonCategory: 'EMERGENCY_LIFE_THREATENING' },
          createdAt: daysAgo(1),
        },
      ],
    });
  }

  if (chainOnline) {
    await buildAndAnchorAuditBatch();
  }

  return {
    facilities: await prisma.facility.count(),
    staff: STAFF.length,
    patients: seededPatients.length,
    clinicalRecords: totalRecordsCreatedOrPresent,
    consents: await prisma.consentCache.count(),
    appointments: await prisma.appointment.count(),
    labOrders: await prisma.labOrder.count(),
    drugStocks: await prisma.drugStock.count(),
    breakGlassEvents: await prisma.breakGlassEvent.count(),
    chainConnected: chainOnline,
    anchoredRecords: totalAnchored,
  };
}

