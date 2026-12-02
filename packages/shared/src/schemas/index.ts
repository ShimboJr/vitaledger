import { z } from 'zod';
import { RegulatorSchema, RoleSchema } from '../constants/roles.js';
import {
  WalletRecoveryStatusSchema,
  WalletStatusSchema,
  WalletTypeSchema,
} from '../constants/wallets.js';
import { ALL_CONSENT_SCOPES_MASK } from '../constants/scopes.js';

export const uuidSchema = z.string().uuid();
export const bytes32HexSchema = z
  .string()
  .regex(/^0x[0-9a-fA-F]{64}$/, 'Must be a 32-byte 0x-prefixed hex string');
export const evmAddressSchema = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/, 'Must be a valid EVM address');
export const hexSignatureSchema = z
  .string()
  .regex(/^0x[0-9a-fA-F]+$/, 'Must be a 0x-prefixed hex signature');

export const scopeMaskSchema = z.number().int().positive().max(ALL_CONSENT_SCOPES_MASK);

// ============================================================================
// Core Entities
// ============================================================================

export const FacilityDtoSchema = z.object({
  id: uuidSchema,
  name: z.string().min(2).max(160),
  code: z.string().min(2).max(40),
  type: z.string().min(2).max(60),
  address: z.string().min(2).max(300),
  state: z.string().min(2).max(80),
  phone: z.string().min(5).max(30),
  email: z.string().email(),
  identityId: bytes32HexSchema,
  status: z.enum(['ACTIVE', 'SUSPENDED', 'INACTIVE']),
  createdAt: z.string().datetime(),
});
export type FacilityDto = z.infer<typeof FacilityDtoSchema>;

export const CreateFacilityDtoSchema = z.object({
  name: z.string().min(2).max(160),
  code: z.string().min(2).max(40),
  type: z.string().min(2).max(60),
  address: z.string().min(2).max(300),
  state: z.string().min(2).max(80),
  phone: z.string().min(5).max(30),
  email: z.string().email(),
});
export type CreateFacilityDto = z.infer<typeof CreateFacilityDtoSchema>;

export const UserDtoSchema = z.object({
  id: uuidSchema,
  email: z.string().email(),
  firstName: z.string().min(1).max(80),
  lastName: z.string().min(1).max(80),
  role: RoleSchema,
  status: z.enum(['PENDING', 'ACTIVE', 'SUSPENDED', 'LOCKED', 'DEACTIVATED']),
  facilityId: uuidSchema.nullable(),
  departmentId: uuidSchema.nullable(),
  mfaEnabled: z.boolean(),
});
export type UserDto = z.infer<typeof UserDtoSchema>;

export const PractitionerDtoSchema = z.object({
  id: uuidSchema,
  userId: uuidSchema,
  identityId: bytes32HexSchema,
  regulator: RegulatorSchema,
  licenceNumber: z.string().min(3).max(60),
  specialty: z.string().min(2).max(100),
  facilityId: uuidSchema,
  departmentId: uuidSchema.nullable(),
  verifiedStatus: z.enum(['PENDING', 'ACTIVE', 'SUSPENDED', 'REVOKED']),
});
export type PractitionerDto = z.infer<typeof PractitionerDtoSchema>;

export const CreatePractitionerDtoSchema = z.object({
  email: z.string().email(),
  firstName: z.string().min(1).max(80),
  lastName: z.string().min(1).max(80),
  role: z.enum(['DOCTOR', 'NURSE', 'LAB_SCIENTIST', 'PHARMACIST']),
  regulator: RegulatorSchema,
  licenceNumber: z.string().min(3).max(60),
  specialty: z.string().min(2).max(100),
  facilityId: uuidSchema,
  departmentId: uuidSchema.optional(),
});
export type CreatePractitionerDto = z.infer<typeof CreatePractitionerDtoSchema>;

export const PatientDtoSchema = z.object({
  id: uuidSchema,
  userId: uuidSchema.nullable(),
  healthId: z.string().min(6).max(32),
  identityId: bytes32HexSchema,
  dob: z.string().datetime(),
  sex: z.enum(['MALE', 'FEMALE', 'OTHER', 'UNKNOWN']),
  bloodGroup: z.string().max(10).nullable(),
  genotype: z.string().max(10).nullable(),
  status: z.enum(['ACTIVE', 'DECEASED', 'RESTRICTED', 'SHREDDED']),
});
export type PatientDto = z.infer<typeof PatientDtoSchema>;

export const CreatePatientDtoSchema = z.object({
  firstName: z.string().min(1).max(80),
  lastName: z.string().min(1).max(80),
  dob: z.string().datetime(),
  sex: z.enum(['MALE', 'FEMALE', 'OTHER', 'UNKNOWN']),
  phone: z.string().min(5).max(30),
  email: z.string().email().optional(),
  address: z.string().max(300).optional(),
  bloodGroup: z.string().max(10).optional(),
  genotype: z.string().max(10).optional(),
  nextOfKin: z
    .object({
      name: z.string().min(1).max(120),
      relationship: z.string().min(1).max(60),
      phone: z.string().min(5).max(30),
    })
    .optional(),
});
export type CreatePatientDto = z.infer<typeof CreatePatientDtoSchema>;

export const ClinicalRecordMetadataDtoSchema = z.object({
  id: uuidSchema,
  patientId: uuidSchema,
  facilityId: uuidSchema,
  authorId: uuidSchema,
  encounterId: uuidSchema.nullable(),
  recordType: z.string().min(2).max(60),
  version: z.number().int().positive(),
  prevHash: bytes32HexSchema,
  contentHash: bytes32HexSchema,
  txHash: bytes32HexSchema.nullable(),
  anchorStatus: z.enum(['PENDING', 'SUBMITTED', 'ANCHORED', 'FAILED']),
  amendReason: z.string().max(500).nullable(),
  anchoredByIdentityId: bytes32HexSchema.nullable(),
  signerAddress: evmAddressSchema.nullable(),
  status: z.enum(['ACTIVE', 'AMENDED', 'RESTRICTED', 'SHREDDED']),
  createdAt: z.string().datetime(),
});
export type ClinicalRecordMetadataDto = z.infer<typeof ClinicalRecordMetadataDtoSchema>;

export const CreateClinicalRecordDtoSchema = z.object({
  patientId: uuidSchema,
  encounterId: uuidSchema.optional(),
  recordType: z.string().min(2).max(60),
  payload: z.record(z.unknown()),
});
export type CreateClinicalRecordDto = z.infer<typeof CreateClinicalRecordDtoSchema>;

export const AmendClinicalRecordDtoSchema = z.object({
  amendReason: z.string().min(5).max(500),
  payload: z.record(z.unknown()),
});
export type AmendClinicalRecordDto = z.infer<typeof AmendClinicalRecordDtoSchema>;

export const GrantConsentDtoSchema = z.object({
  patientIdentityId: bytes32HexSchema,
  granteeIdentityId: bytes32HexSchema,
  scopeMask: scopeMaskSchema,
  expiresAt: z.number().int().positive(),
  purpose: z.string().min(3).max(300),
  purposeHash: bytes32HexSchema.optional(),
  deadline: z.number().int().positive().optional(),
  signature: hexSignatureSchema.optional(),
  signerAddress: evmAddressSchema.optional(),
});
export type GrantConsentDto = z.infer<typeof GrantConsentDtoSchema>;

export const ConsentRequestDtoSchema = z.object({
  patientId: uuidSchema,
  scopeMask: scopeMaskSchema,
  purpose: z.string().min(3).max(300),
  expiresAt: z.string().datetime(),
});
export type ConsentRequestDto = z.infer<typeof ConsentRequestDtoSchema>;

// ============================================================================
// Wallet & Identity DTOs (Multi-wallet from day one)
// ============================================================================

export const WalletDtoSchema = z.object({
  id: uuidSchema,
  userId: uuidSchema,
  identityId: bytes32HexSchema.nullable(),
  address: evmAddressSchema,
  type: WalletTypeSchema,
  status: WalletStatusSchema,
  isPrimary: z.boolean(),
  label: z.string().max(80).nullable(),
  chainId: z.number().int().positive(),
  linkTxHash: bytes32HexSchema.nullable(),
  linkedAt: z.string().datetime().nullable(),
  verifiedAt: z.string().datetime().nullable(),
  lastUsedAt: z.string().datetime().nullable(),
  revokedAt: z.string().datetime().nullable(),
  revokeReason: z.string().max(240).nullable(),
});
export type WalletDto = z.infer<typeof WalletDtoSchema>;

export const CreateWalletChallengeDtoSchema = z.object({
  address: evmAddressSchema,
  chainId: z.number().int().positive().optional(),
});
export type CreateWalletChallengeDto = z.infer<typeof CreateWalletChallengeDtoSchema>;

export const LinkExternalWalletDtoSchema = z.object({
  challengeId: uuidSchema,
  address: evmAddressSchema,
  siweSignature: hexSignatureSchema,
  eip712Signature: hexSignatureSchema,
  deadline: z.number().int().positive(),
  label: z.string().min(1).max(80).optional(),
  mfaCode: z.string().min(6).max(12),
});
export type LinkExternalWalletDto = z.infer<typeof LinkExternalWalletDtoSchema>;

export const SetPrimaryWalletDtoSchema = z.object({
  walletId: uuidSchema,
});
export type SetPrimaryWalletDto = z.infer<typeof SetPrimaryWalletDtoSchema>;

export const UnlinkWalletDtoSchema = z.object({
  walletId: uuidSchema,
  replacementPrimaryWalletId: uuidSchema.optional(),
  reason: z.string().min(3).max(240).optional(),
});
export type UnlinkWalletDto = z.infer<typeof UnlinkWalletDtoSchema>;

export const WalletRecoveryRequestDtoSchema = z.object({
  id: uuidSchema,
  identityId: bytes32HexSchema,
  newAddress: evmAddressSchema,
  requestedBy: uuidSchema,
  status: WalletRecoveryStatusSchema,
  executeAfter: z.string().datetime(),
  txHash: bytes32HexSchema.nullable(),
  createdAt: z.string().datetime(),
});
export type WalletRecoveryRequestDto = z.infer<typeof WalletRecoveryRequestDtoSchema>;

export const BreakGlassRequestDtoSchema = z.object({
  patientId: uuidSchema,
  justification: z.string().min(10).max(500),
});
export type BreakGlassRequestDto = z.infer<typeof BreakGlassRequestDtoSchema>;
