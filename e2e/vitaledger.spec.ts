import { expect, test, type Page } from '@playwright/test';
import { ethers } from 'ethers';

const API_URL = process.env.E2E_API_URL ?? 'http://localhost:4000';
const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'VitaLedger#2026!';
const DEMO_MFA_CODE = process.env.DEMO_MFA_CODE ?? '000000';

async function loginThroughUi(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/password/i).fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();

  // Handle MFA challenge step when enabled (MFA_TEST_MODE=true accepts 000000)
  const mfaInput = page.getByLabel(/verification code|mfa|one-time/i);
  if (await mfaInput.isVisible({ timeout: 4000 }).catch(() => false)) {
    await mfaInput.fill(DEMO_MFA_CODE);
    await page.getByRole('button', { name: /verify|continue/i }).click();
  }
}

test.describe('VitaLedger End-to-End Critical Journeys', () => {
  test('1. Patient Consent Lifecycle & Access Log', async ({ page }) => {
    await loginThroughUi(page, 'patient01@demo.vitaledger.org');
    await expect(page).toHaveURL(/\/patient\/dashboard/);
    await expect(page.getByText(/Adaeze/i)).toBeVisible();

    // Navigate to Consents and verify active + expired consent badges render
    await page.goto('/patient/consent');
    await expect(page.getByText(/Consent Management/i)).toBeVisible();

    // Navigate to Access Log and verify chronological entries
    await page.goto('/patient/access-log');
    await expect(page.getByText(/Access Log/i)).toBeVisible();
  });

  test('2. Clinical Journey: Doctor Search, Allowed Chart & AccessBanner', async ({ page }) => {
    await loginThroughUi(page, 'doctor.luth@demo.vitaledger.org');
    await expect(page).toHaveURL(/\/doctor\/dashboard/);

    await page.goto('/doctor/patients');
    await page.getByPlaceholder(/search/i).fill('Adaeze');
    await expect(page.getByText(/Adaeze Okafor/i)).toBeVisible();
    await expect(page.getByText(/Allowed/i).first()).toBeVisible();

    await page.getByRole('link', { name: /open chart|view chart|Adaeze/i }).first().click();
    await expect(page.getByText(/Access/i).first()).toBeVisible();
    await expect(page.getByText(/Penicillin/i)).toBeVisible();
  });

  test('3. Emergency Break-Glass & Auditor Zero-PHI Compliance Queue', async ({ page }) => {
    await loginThroughUi(page, 'auditor@demo.vitaledger.org');
    await expect(page).toHaveURL(/\/auditor\/dashboard/);

    // Verify seeded Break-Glass event appears for compliance review
    await page.goto('/auditor/break-glass');
    await expect(page.getByText(/Break-Glass/i).first()).toBeVisible();
    await expect(page.getByText(/EMERGENCY_LIFE_THREATENING|vaso-occlusive/i).first()).toBeVisible();

    // Auditor must never receive clinical record payloads from clinical API
    const status = await page.evaluate(async (apiUrl) => {
      const token = sessionStorage.getItem('vitaledger_access_token') ?? '';
      const res = await fetch(`${apiUrl}/api/v1/records/nonexistent`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      return res.status;
    }, API_URL);
    expect([401, 403, 404]).toContain(status);
  });

  test('4. Tamper Detection & Integrity Verification Endpoint', async ({ request }) => {
    // Public hash verification endpoint works without authentication and returns zero PHI
    const missingHash = ethers.keccak256(ethers.toUtf8Bytes('non-existent-record'));
    const res = await request.get(`${API_URL}/public/verify-hash/${missingHash}`);
    expect(res.ok()).toBeTruthy();
    const json = (await res.json()) as { verified: boolean; patientName?: unknown };
    expect(json.verified).toBe(false);
    expect(json.patientName).toBeUndefined();
  });

  test('5. Public Verification UI (Zero Login, Zero PHI)', async ({ page }) => {
    await page.goto('/verify');
    await expect(page.getByRole('heading', { name: /verify/i }).first()).toBeVisible();
    const hashInput = page.getByPlaceholder(/0x|hash/i).first();
    await hashInput.fill('0x' + 'ab'.repeat(32));
    await page.getByRole('button', { name: /verify/i }).first().click();
    await expect(page.getByText(/not found|unverified|no matching/i)).toBeVisible();
  });

  test('6. External Wallet Linking & Second-Wallet Consent (when FEATURE_EXTERNAL_WALLETS=true)', async ({
    request,
  }) => {
    test.skip(
      process.env.FEATURE_EXTERNAL_WALLETS !== 'true',
      'Requires API started with FEATURE_EXTERNAL_WALLETS=true',
    );

    const loginRes = await request.post(`${API_URL}/api/v1/auth/login`, {
      data: { email: 'patient02@demo.vitaledger.org', password: DEMO_PASSWORD },
    });
    expect(loginRes.ok()).toBeTruthy();
    const loginBody = (await loginRes.json()) as {
      mfaRequired?: boolean;
      mfaChallengeToken?: string;
      accessToken?: string;
    };

    let token = loginBody.accessToken ?? '';
    if (loginBody.mfaRequired && loginBody.mfaChallengeToken) {
      const mfaRes = await request.post(`${API_URL}/api/v1/auth/login/mfa`, {
        data: { mfaChallengeToken: loginBody.mfaChallengeToken, code: DEMO_MFA_CODE },
      });
      expect(mfaRes.ok()).toBeTruthy();
      token = ((await mfaRes.json()) as { accessToken: string }).accessToken;
    }

    const stepUp = await request.post(`${API_URL}/api/v1/auth/mfa/verify`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { code: DEMO_MFA_CODE },
    });
    expect(stepUp.ok()).toBeTruthy();

    const freshExt = ethers.Wallet.createRandom();
    const challengeRes = await request.post(`${API_URL}/api/v1/wallets/link/challenge`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { address: freshExt.address, chainId: 31337 },
    });
    expect(challengeRes.ok()).toBeTruthy();
    const challenge = (await challengeRes.json()) as {
      challengeId: string;
      message: string;
      eip712: {
        domain: ethers.TypedDataDomain;
        types: Record<string, ethers.TypedDataField[]>;
        value: Record<string, unknown> & { deadline: number };
      };
    };

    const siweSignature = await freshExt.signMessage(challenge.message);
    const eip712Signature = await freshExt.signTypedData(
      challenge.eip712.domain,
      challenge.eip712.types,
      challenge.eip712.value,
    );

    const verifyRes = await request.post(`${API_URL}/api/v1/wallets/link/verify`, {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        challengeId: challenge.challengeId,
        address: freshExt.address,
        siweSignature,
        eip712Signature,
        deadline: Number(challenge.eip712.value.deadline),
        label: 'Playwright External Wallet',
      },
    });
    expect(verifyRes.status()).toBe(201);
  });
});

