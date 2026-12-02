export const ConsentScope = {
  DEMOGRAPHICS: 1,
  ALLERGIES: 2,
  MEDICATIONS: 4,
  DIAGNOSES: 8,
  VITALS: 16,
  LAB: 32,
  IMAGING: 64,
  NOTES: 128,
  IMMUNIZATIONS: 256,
  SENSITIVE: 512,
} as const;

export type ConsentScopeBit = (typeof ConsentScope)[keyof typeof ConsentScope];

export const ALL_CONSENT_SCOPES_MASK = 1023;

export const CONSENT_SCOPE_LABELS: Record<ConsentScopeBit, string> = {
  [ConsentScope.DEMOGRAPHICS]: 'Demographics',
  [ConsentScope.ALLERGIES]: 'Allergies',
  [ConsentScope.MEDICATIONS]: 'Medications',
  [ConsentScope.DIAGNOSES]: 'Diagnoses',
  [ConsentScope.VITALS]: 'Vitals',
  [ConsentScope.LAB]: 'Lab Results',
  [ConsentScope.IMAGING]: 'Imaging Reports',
  [ConsentScope.NOTES]: 'Clinical Notes',
  [ConsentScope.IMMUNIZATIONS]: 'Immunizations',
  [ConsentScope.SENSITIVE]: 'Sensitive Records',
};

/** Returns true if `mask` includes every bit in `requiredScope`. */
export function hasScope(mask: number, requiredScope: number): boolean {
  if (requiredScope <= 0) return false;
  return (mask & requiredScope) === requiredScope;
}

/** Combines multiple scope bits into a single bitmask. */
export function combineScopes(...scopes: readonly number[]): number {
  return scopes.reduce((acc, s) => acc | s, 0);
}

/** Decodes a scope bitmask into its individual active scope bits. */
export function decodeScopeMask(mask: number): ConsentScopeBit[] {
  return Object.values(ConsentScope).filter((bit) => (mask & bit) === bit);
}

/** Validates that a scope mask is a positive integer within the supported bit range. */
export function isValidScopeMask(mask: number): boolean {
  return Number.isInteger(mask) && mask > 0 && (mask & ~ALL_CONSENT_SCOPES_MASK) === 0;
}
