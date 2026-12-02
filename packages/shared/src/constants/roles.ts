import { z } from 'zod';

export const Role = {
  PATIENT: 'PATIENT',
  DOCTOR: 'DOCTOR',
  NURSE: 'NURSE',
  FRONT_DESK: 'FRONT_DESK',
  LAB_SCIENTIST: 'LAB_SCIENTIST',
  PHARMACIST: 'PHARMACIST',
  FACILITY_ADMIN: 'FACILITY_ADMIN',
  AUDITOR: 'AUDITOR',
  SUPER_ADMIN: 'SUPER_ADMIN',
  INSURER: 'INSURER',
} as const;

export type Role = (typeof Role)[keyof typeof Role];

export const RoleSchema = z.enum([
  'PATIENT',
  'DOCTOR',
  'NURSE',
  'FRONT_DESK',
  'LAB_SCIENTIST',
  'PHARMACIST',
  'FACILITY_ADMIN',
  'AUDITOR',
  'SUPER_ADMIN',
  'INSURER',
]);

/** Roles permitted to participate in clinical workflows (subject to consent). */
export const CLINICAL_ROLES: readonly Role[] = [
  Role.DOCTOR,
  Role.NURSE,
  Role.LAB_SCIENTIST,
  Role.PHARMACIST,
] as const;

/** Separation of duties: administrative/audit roles can NEVER read clinical content. */
export const NON_CLINICAL_ADMIN_ROLES: readonly Role[] = [
  Role.FACILITY_ADMIN,
  Role.AUDITOR,
  Role.SUPER_ADMIN,
] as const;

/** Roles whose identities are registered on-chain. */
export const ON_CHAIN_IDENTITY_ROLES: readonly Role[] = [
  Role.PATIENT,
  Role.DOCTOR,
  Role.NURSE,
  Role.LAB_SCIENTIST,
  Role.PHARMACIST,
] as const;

export const Regulator = {
  MDCN: 'MDCN',
  NMCN: 'NMCN',
  PCN: 'PCN',
  MLSCN: 'MLSCN',
} as const;

export type Regulator = (typeof Regulator)[keyof typeof Regulator];

export const RegulatorSchema = z.enum(['MDCN', 'NMCN', 'PCN', 'MLSCN']);
