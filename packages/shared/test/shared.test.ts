import { describe, expect, it } from 'vitest';
import {
  ConsentScope,
  combineScopes,
  decodeScopeMask,
  hasScope,
  isValidScopeMask,
  canonicalise,
  hashRecord,
  derivePatientIdentityId,
  derivePractitionerIdentityId,
  deriveFacilityIdentityId,
  buildEip712Domain,
  buildWalletLinkSiweMessage,
} from '../src/index.js';

describe('@vitaledger/shared', () => {
  it('handles consent scope bitmasks accurately', () => {
    const mask = combineScopes(ConsentScope.DEMOGRAPHICS, ConsentScope.LAB, ConsentScope.VITALS);
    expect(mask).toBe(1 + 32 + 16);
    expect(hasScope(mask, ConsentScope.LAB)).toBe(true);
    expect(hasScope(mask, ConsentScope.SENSITIVE)).toBe(false);
    expect(decodeScopeMask(mask)).toEqual([
      ConsentScope.DEMOGRAPHICS,
      ConsentScope.VITALS,
      ConsentScope.LAB,
    ]);
    expect(isValidScopeMask(mask)).toBe(true);
    expect(isValidScopeMask(0)).toBe(false);
    expect(isValidScopeMask(2048)).toBe(false);
  });

  it('canonicalises JSON deterministically regardless of key order', () => {
    const a = { z: 1, a: { d: 4, b: [3, 2, { y: 'y', x: 'x' }] } };
    const b = { a: { b: [3, 2, { x: 'x', y: 'y' }], d: 4 }, z: 1 };
    expect(canonicalise(a)).toBe(canonicalise(b));
    expect(hashRecord(a, 'salt-1234')).toBe(hashRecord(b, 'salt-1234'));
    expect(hashRecord(a, 'salt-1234')).not.toBe(hashRecord(a, 'salt-9999'));
  });

  it('derives distinct bytes32 identityIds per actor kind', () => {
    const pepper = 'test-pepper-at-least-16-chars';
    const p = derivePatientIdentityId('VL-0001-9', pepper);
    const doc = derivePractitionerIdentityId('prac-1', pepper);
    const fac = deriveFacilityIdentityId('fac-1', pepper);
    expect(p).toMatch(/^0x[0-9a-f]{64}$/);
    expect(doc).toMatch(/^0x[0-9a-f]{64}$/);
    expect(fac).toMatch(/^0x[0-9a-f]{64}$/);
    expect(new Set([p, doc, fac]).size).toBe(3);
  });

  it('builds EIP-712 domain and SIWE challenge messages', () => {
    const domain = buildEip712Domain(31337, '0x0000000000000000000000000000000000000001');
    expect(domain.name).toBe('VitaLedger');
    const siwe = buildWalletLinkSiweMessage({
      domain: 'vitaledger.local',
      address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
      statement: 'Link this wallet to your VitaLedger identity',
      uri: 'https://vitaledger.local',
      chainId: 31337,
      nonce: 'abc123',
      issuedAt: '2026-01-01T00:00:00.000Z',
      expirationTime: '2026-01-01T00:10:00.000Z',
    });
    expect(siwe).toContain('Chain ID: 31337');
    expect(siwe).toContain('Nonce: abc123');
  });
});
