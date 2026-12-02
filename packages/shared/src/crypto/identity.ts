import { keccak256, toUtf8Bytes } from 'ethers';

function assertServerPepper(pepper: string): void {
  if (!pepper || pepper.trim().length < 16) {
    throw new Error('IDENTITY_PEPPER must be a non-empty server-side secret (>= 16 chars)');
  }
}

/**
 * Server-side only: derives a pseudonymous on-chain patient identityId.
 * Never expose `pepper` to client code.
 */
export function derivePatientIdentityId(healthId: string, pepper: string): string {
  assertServerPepper(pepper);
  if (!healthId.trim()) {
    throw new Error('healthId is required');
  }
  return keccak256(toUtf8Bytes(`${healthId.trim()}${pepper}`));
}

/**
 * Server-side only: derives a pseudonymous on-chain practitioner identityId.
 */
export function derivePractitionerIdentityId(practitionerId: string, pepper: string): string {
  assertServerPepper(pepper);
  if (!practitionerId.trim()) {
    throw new Error('practitionerId is required');
  }
  return keccak256(toUtf8Bytes(`PRACTITIONER:${practitionerId.trim()}${pepper}`));
}

/**
 * Server-side only: derives a pseudonymous on-chain facility identityId.
 */
export function deriveFacilityIdentityId(facilityId: string, pepper: string): string {
  assertServerPepper(pepper);
  if (!facilityId.trim()) {
    throw new Error('facilityId is required');
  }
  return keccak256(toUtf8Bytes(`FACILITY:${facilityId.trim()}${pepper}`));
}

export type IdentityActorKind = 'PATIENT' | 'PRACTITIONER' | 'FACILITY';

/**
 * Server-side only: derives an identityId for any on-chain actor kind.
 */
export function deriveIdentityId(kind: IdentityActorKind, rawId: string, pepper: string): string {
  switch (kind) {
    case 'PATIENT':
      return derivePatientIdentityId(rawId, pepper);
    case 'PRACTITIONER':
      return derivePractitionerIdentityId(rawId, pepper);
    case 'FACILITY':
      return deriveFacilityIdentityId(rawId, pepper);
  }
}
