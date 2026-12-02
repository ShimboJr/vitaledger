import crypto from 'node:crypto';
import argon2 from 'argon2';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import { CLINICAL_ROLES, Role } from '@vitaledger/shared';
import type { Regulator, Sex } from '@prisma/client';
import { ProviderStatus, UserStatus, VerificationTokenType } from '@prisma/client';
import { ethers } from 'ethers';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { sendMail } from '../config/mailer.js';
import { prisma } from '../config/prisma.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../errors/AppError.js';
import { chainService } from './chain.service.js';
import {
  decryptSecretString,
  derivePractitionerId,
  encryptSecret,
  sha256Hex,
} from './crypto.service.js';
import { registerPatientProfile } from './patient.service.js';
import { provisionManagedWallet } from './wallet.service.js';

// Allow +/- 1 TOTP step (30s) per RFC 6238 for network latency and clock drift
authenticator.options = { window: 1 };

function buildAppUrl(routePath: string, query?: Record<string, string>): string {
  const base = env.APP_ORIGIN.replace(/\/+$/, '');
  const normalizedPath = routePath.startsWith('/') ? routePath : `/${routePath}`;
  if (!query) return `${base}${normalizedPath}`;
  const qs = new URLSearchParams(query).toString();
  return `${base}${normalizedPath}?${qs}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderActionEmailHtml(params: {
  heading: string;
  body: string;
  ctaLabel: string;
  ctaUrl: string;
  token: string;
  footer?: string;
}): string {
  return [
    '<div style="font-family:Inter,Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a;line-height:1.5">',
    `<h2 style="margin:0 0 12px;font-size:20px;color:#0f172a">${escapeHtml(params.heading)}</h2>`,
    `<p style="margin:0 0 20px;font-size:14px;color:#334155">${escapeHtml(params.body)}</p>`,
    `<p style="margin:0 0 20px"><a href="${escapeHtml(params.ctaUrl)}" style="display:inline-block;background:#0d9488;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px">${escapeHtml(params.ctaLabel)}</a></p>`,
    `<p style="margin:0 0 12px;font-size:12px;color:#475569">Or copy and paste this link into your browser:<br/><a href="${escapeHtml(params.ctaUrl)}" style="color:#0d9488;word-break:break-all">${escapeHtml(params.ctaUrl)}</a></p>`,
    `<p style="margin:0 0 12px;font-size:12px;color:#475569">Manual token: <code style="background:#f1f5f9;padding:2px 6px;border-radius:4px;font-family:monospace">${escapeHtml(params.token)}</code></p>`,
    params.footer
      ? `<p style="margin:16px 0 0;font-size:12px;color:#64748b">${escapeHtml(params.footer)}</p>`
      : '',
    '</div>',
  ].join('');
}

const COMMON_PASSWORDS = new Set([
  'password',
  'password123',
  'password123!',
  '1234567890',
  'qwerty12345',
  'admin12345',
  'welcome123',
  'letmein123',
  'vitaledger',
  'vitaledger123',
  'changeme123',
]);

export function assertStrongPassword(password: string): void {
  if (password.length < 10 || password.length > 128) {
    throw new BadRequestError('Password must be between 10 and 128 characters', 'WEAK_PASSWORD');
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    throw new BadRequestError(
      'Password is too common; choose a stronger password',
      'WEAK_PASSWORD',
    );
  }
  if (
    !/[A-Z]/.test(password) ||
    !/[a-z]/.test(password) ||
    !/[0-9]/.test(password) ||
    !/[^A-Za-z0-9]/.test(password)
  ) {
    throw new BadRequestError(
      'Password must include uppercase, lowercase, number, and special character',
      'WEAK_PASSWORD',
    );
  }
}

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });
}

export function verifyPassword(hash: string, password: string): Promise<boolean> {
  return argon2.verify(hash, password);
}

function parseDurationMs(expr: string, fallbackMs: number): number {
  const m = /^(\d+)([smhd])$/.exec(expr.trim());
  if (!m || !m[1] || !m[2]) return fallbackMs;
  const n = Number(m[1]);
  switch (m[2]) {
    case 's':
      return n * 1000;
    case 'm':
      return n * 60 * 1000;
    case 'h':
      return n * 60 * 60 * 1000;
    case 'd':
      return n * 24 * 60 * 60 * 1000;
    default:
      return fallbackMs;
  }
}

async function resolveUserIdentityId(userId: string, role: Role): Promise<string | null> {
  if (role === Role.PATIENT) {
    const p = await prisma.patient.findUnique({ where: { userId }, select: { identityId: true } });
    return p?.identityId ?? null;
  }
  if (CLINICAL_ROLES.includes(role)) {
    const pr = await prisma.practitioner.findUnique({
      where: { userId },
      select: { identityId: true },
    });
    return pr?.identityId ?? null;
  }
  return null;
}

function signAccessToken(payload: {
  userId: string;
  sessionId: string;
  role: Role;
  facilityId: string | null;
  identityId: string | null;
}): string {
  return jwt.sign(
    {
      sid: payload.sessionId,
      role: payload.role,
      facilityId: payload.facilityId,
      identityId: payload.identityId,
    },
    env.JWT_ACCESS_SECRET,
    {
      subject: payload.userId,
      expiresIn: env.JWT_ACCESS_EXPIRES_IN,
    } as SignOptions,
  );
}

function signRefreshToken(payload: {
  userId: string;
  sessionId: string;
  familyId: string;
}): string {
  return jwt.sign(
    {
      sid: payload.sessionId,
      fid: payload.familyId,
    },
    env.JWT_REFRESH_SECRET,
    {
      subject: payload.userId,
      expiresIn: env.JWT_REFRESH_EXPIRES_IN,
    } as SignOptions,
  );
}

async function issueSessionTokens(params: {
  user: { id: string; role: Role; facilityId: string | null };
  ip?: string;
  ua?: string;
  device?: string;
  mfaVerifiedAt: Date | null;
  familyId?: string;
}) {
  const identityId = await resolveUserIdentityId(params.user.id, params.user.role);
  const familyId = params.familyId ?? crypto.randomUUID();
  const refreshExpiresMs = parseDurationMs(env.JWT_REFRESH_EXPIRES_IN, 7 * 24 * 60 * 60 * 1000);
  const expiresAt = new Date(Date.now() + refreshExpiresMs);

  const sessionId = crypto.randomUUID();
  const refreshToken = signRefreshToken({
    userId: params.user.id,
    sessionId,
    familyId,
  });

  await prisma.session.create({
    data: {
      id: sessionId,
      userId: params.user.id,
      tokenHash: sha256Hex(refreshToken),
      familyId,
      device: params.device ?? null,
      ip: params.ip ?? null,
      ua: params.ua ?? null,
      mfaVerifiedAt: params.mfaVerifiedAt,
      expiresAt,
    },
  });

  const accessToken = signAccessToken({
    userId: params.user.id,
    sessionId,
    role: params.user.role,
    facilityId: params.user.facilityId,
    identityId,
  });

  return {
    accessToken,
    refreshToken,
    sessionId,
    identityId,
    expiresAt,
  };
}

export async function registerPatientSelf(params: {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  dob: Date;
  sex: Sex;
  phone?: string;
  address?: string;
  bloodGroup?: string;
  genotype?: string;
}) {
  assertStrongPassword(params.password);
  const emailLower = params.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email: emailLower } });
  if (existing) {
    throw new ConflictError('An account with this email already exists');
  }

  const passwordHash = await hashPassword(params.password);
  const user = await prisma.user.create({
    data: {
      email: emailLower,
      phone: params.phone ?? null,
      passwordHash,
      firstName: params.firstName.trim(),
      lastName: params.lastName.trim(),
      role: Role.PATIENT,
      status: UserStatus.PENDING,
    },
  });

  const { patient, walletAddress } = await registerPatientProfile({
    userId: user.id,
    firstName: params.firstName.trim(),
    lastName: params.lastName.trim(),
    dob: params.dob,
    sex: params.sex,
    phone: params.phone,
    email: emailLower,
    address: params.address,
    bloodGroup: params.bloodGroup,
    genotype: params.genotype,
  });

  const rawToken = crypto.randomBytes(32).toString('hex');
  await prisma.verificationToken.create({
    data: {
      userId: user.id,
      email: emailLower,
      type: VerificationTokenType.EMAIL_VERIFY,
      tokenHash: sha256Hex(rawToken),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  });

  const verifyUrl = buildAppUrl('/verify-email', { token: rawToken });
  await sendMail({
    to: emailLower,
    subject: 'Verify your VitaLedger account',
    text: `Your VitaLedger Health ID is ${patient.healthId}.\n\nVerify your email: ${verifyUrl}\n\nVerify your email with token: ${rawToken}`,
    html: renderActionEmailHtml({
      heading: 'Verify your VitaLedger account',
      body: `Welcome to VitaLedger. Your Health ID is ${patient.healthId}. Click below to verify your email address and activate your account.`,
      ctaLabel: 'Verify Email Address',
      ctaUrl: verifyUrl,
      token: rawToken,
      footer: 'This verification link expires in 24 hours.',
    }),
  });

  return {
    userId: user.id,
    email: user.email,
    patientId: patient.id,
    healthId: patient.healthId,
    identityId: patient.identityId,
    walletAddress,
    verificationRequired: true,
    // In test mode only, allow test harness to inspect token or read mail outbox
  };
}

export async function verifyEmailToken(rawToken: string) {
  const tokenHash = sha256Hex(rawToken.trim());
  const record = await prisma.verificationToken.findUnique({ where: { tokenHash } });
  if (!record || record.type !== VerificationTokenType.EMAIL_VERIFY) {
    throw new BadRequestError('Invalid email verification token');
  }
  if (record.usedAt) {
    throw new ConflictError('Verification token has already been used');
  }
  if (record.expiresAt <= new Date()) {
    throw new BadRequestError('Verification token has expired');
  }

  await prisma.$transaction([
    prisma.verificationToken.update({
      where: { id: record.id },
      data: { usedAt: new Date() },
    }),
    prisma.user.update({
      where: { id: record.userId ?? '' },
      data: {
        status: UserStatus.ACTIVE,
        emailVerifiedAt: new Date(),
      },
    }),
  ]);

  return { verified: true, email: record.email };
}

export async function inviteStaffMember(params: {
  invitedByUserId: string;
  inviterRole: Role;
  inviterFacilityId: string | null;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  facilityId: string;
  departmentId?: string;
  regulator?: Regulator;
  licenceNumber?: string;
  specialty?: string;
}) {
  if (params.role === Role.PATIENT || params.role === Role.SUPER_ADMIN) {
    throw new BadRequestError('Cannot invite PATIENT or SUPER_ADMIN via staff invite');
  }
  if (
    params.inviterRole === Role.FACILITY_ADMIN &&
    params.inviterFacilityId !== params.facilityId
  ) {
    throw new ForbiddenError('FACILITY_ADMIN can only invite staff to their own facility');
  }

  const facility = await prisma.facility.findUnique({ where: { id: params.facilityId } });
  if (!facility) {
    throw new NotFoundError('Facility not found');
  }

  const isClinical = CLINICAL_ROLES.includes(params.role);
  if (isClinical && (!params.regulator || !params.licenceNumber || !params.specialty)) {
    throw new BadRequestError('Clinical roles require regulator, licenceNumber, and specialty');
  }

  const emailLower = params.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email: emailLower } });
  if (existing) {
    throw new ConflictError('A user with this email already exists');
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  await prisma.verificationToken.create({
    data: {
      email: emailLower,
      type: VerificationTokenType.STAFF_INVITE,
      tokenHash: sha256Hex(rawToken),
      metadata: {
        invitedByUserId: params.invitedByUserId,
        firstName: params.firstName.trim(),
        lastName: params.lastName.trim(),
        role: params.role,
        facilityId: params.facilityId,
        departmentId: params.departmentId ?? null,
        regulator: params.regulator ?? null,
        licenceNumber: params.licenceNumber ?? null,
        specialty: params.specialty ?? null,
      },
      expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
    },
  });

  const inviteUrl = buildAppUrl('/accept-invite', { token: rawToken });
  await sendMail({
    to: emailLower,
    subject: `VitaLedger Staff Invitation (${facility.name})`,
    text: `You have been invited as ${params.role} at ${facility.name}.\n\nAccept your invitation: ${inviteUrl}\n\nAccept invite token: ${rawToken}`,
    html: renderActionEmailHtml({
      heading: `You're invited to ${facility.name}`,
      body: `You have been invited to join VitaLedger as ${params.role} at ${facility.name}. Click below to set your password and activate your staff account.`,
      ctaLabel: 'Accept Staff Invitation',
      ctaUrl: inviteUrl,
      token: rawToken,
      footer: 'This invitation link expires in 72 hours.',
    }),
  });

  return {
    email: emailLower,
    role: params.role,
    facilityId: params.facilityId,
    expiresInHours: 72,
  };
}

export async function acceptStaffInvite(params: { token: string; password: string }) {
  assertStrongPassword(params.password);
  const tokenHash = sha256Hex(params.token.trim());
  const invite = await prisma.verificationToken.findUnique({ where: { tokenHash } });
  if (!invite || invite.type !== VerificationTokenType.STAFF_INVITE) {
    throw new BadRequestError('Invalid staff invite token');
  }
  if (invite.usedAt) {
    throw new ConflictError('Staff invite token has already been used');
  }
  if (invite.expiresAt <= new Date()) {
    throw new BadRequestError('Staff invite token has expired');
  }

  const meta = invite.metadata as {
    firstName: string;
    lastName: string;
    role: Role;
    facilityId: string;
    departmentId: string | null;
    regulator: Regulator | null;
    licenceNumber: string | null;
    specialty: string | null;
  };

  const existing = await prisma.user.findUnique({ where: { email: invite.email } });
  if (existing) {
    throw new ConflictError('User already exists');
  }

  const passwordHash = await hashPassword(params.password);
  const isClinical = CLINICAL_ROLES.includes(meta.role);

  const user = await prisma.user.create({
    data: {
      email: invite.email,
      passwordHash,
      firstName: meta.firstName,
      lastName: meta.lastName,
      role: meta.role,
      status: UserStatus.ACTIVE,
      emailVerifiedAt: new Date(),
      facilityId: meta.facilityId,
      departmentId: meta.departmentId,
    },
  });

  await prisma.verificationToken.update({
    where: { id: invite.id },
    data: { usedAt: new Date(), userId: user.id },
  });

  let practitionerId: string | null = null;
  let identityId: string | null = null;

  if (isClinical && meta.regulator && meta.licenceNumber && meta.specialty) {
    const newPracId = crypto.randomUUID();
    identityId = derivePractitionerId(newPracId);
    const practitioner = await prisma.practitioner.create({
      data: {
        id: newPracId,
        userId: user.id,
        identityId,
        regulator: meta.regulator,
        licenceNumber: meta.licenceNumber,
        specialty: meta.specialty,
        facilityId: meta.facilityId,
        departmentId: meta.departmentId,
        verifiedStatus: ProviderStatus.ACTIVE,
        verifiedAt: new Date(),
      },
    });
    practitionerId = practitioner.id;

    const facility = await prisma.facility.findUniqueOrThrow({
      where: { id: meta.facilityId },
    });

    const wallet = await provisionManagedWallet({
      userId: user.id,
      identityId,
      isPrimary: true,
      label: 'Primary Practitioner Wallet',
    });

    await chainService.enqueueJob(
      'IDENTITY_CREATE',
      {
        walletId: wallet.id,
        identityId,
        kind: 1, // PRACTITIONER
        initialWallet: wallet.address,
      },
      `prac-identity:${practitioner.id}`,
    );
    await chainService.enqueueJob(
      'PROVIDER_REGISTER',
      {
        identityId,
        licenceHash: ethers.keccak256(
          ethers.toUtf8Bytes(`${meta.regulator}:${meta.licenceNumber}`),
        ),
        roleType: ethers.keccak256(ethers.toUtf8Bytes(meta.role)),
        facilityIdentityId: facility.identityId,
      },
      `prac-reg:${practitioner.id}`,
    );
    await chainService.enqueueJob(
      'PROVIDER_VERIFY',
      { identityId },
      `prac-verify:${practitioner.id}`,
    );
    await chainService.processPendingJobs(10);
  } else {
    // Non-clinical staff still receive a managed wallet keyed to userId
    await provisionManagedWallet({
      userId: user.id,
      identityId: null,
      isPrimary: true,
      label: 'Staff Managed Wallet',
    });
  }

  return {
    userId: user.id,
    email: user.email,
    role: user.role,
    practitionerId,
    identityId,
    mfaSetupRecommended: true,
  };
}

async function verifyMfaCodeForUser(
  user: { id: string; email: string; mfaSecretEnc: string | null; mfaBackupCodesHash: unknown },
  code: string,
): Promise<'TOTP' | 'BACKUP_CODE' | 'EMAIL_OTP' | null> {
  const clean = code.trim();
  // Demo/test MFA bypass: ONLY honored when MFA_TEST_MODE=true in non-production environments
  if (env.MFA_TEST_MODE && env.NODE_ENV !== 'production' && clean === '000000') {
    return 'TOTP';
  }
  if (user.mfaSecretEnc) {
    try {
      const parsed = JSON.parse(user.mfaSecretEnc) as {
        wrappedKey: string;
        iv: string;
        authTag: string;
        kekVersion: number;
      };
      const secret = decryptSecretString(parsed);
      if (authenticator.check(clean, secret)) {
        return 'TOTP';
      }
    } catch (err: unknown) {
      // Never block backup-code or email-OTP recovery if TOTP secret cannot be decrypted (e.g. KEK mismatch)
      logger.warn(
        { userId: user.id, err: err instanceof Error ? err.message : 'decrypt_failed' },
        'Failed to decrypt user TOTP secret; falling back to backup codes / email OTP',
      );
    }
  }

  if (Array.isArray(user.mfaBackupCodesHash)) {
    const hashes = user.mfaBackupCodesHash as string[];
    const candidateHash = sha256Hex(clean.toUpperCase());
    const idx = hashes.indexOf(candidateHash);
    if (idx !== -1) {
      const remaining = hashes.filter((_, i) => i !== idx);
      await prisma.user.update({
        where: { id: user.id },
        data: { mfaBackupCodesHash: remaining },
      });
      return 'BACKUP_CODE';
    }
  }

  const emailOtp = await prisma.verificationToken.findFirst({
    where: {
      userId: user.id,
      type: VerificationTokenType.EMAIL_OTP,
      tokenHash: sha256Hex(clean),
      usedAt: null,
      expiresAt: { gt: new Date() },
    },
  });
  if (emailOtp) {
    await prisma.verificationToken.update({
      where: { id: emailOtp.id },
      data: { usedAt: new Date() },
    });
    return 'EMAIL_OTP';
  }

  return null;
}

export async function loginWithPassword(params: {
  email: string;
  password: string;
  mfaCode?: string;
  ip?: string;
  ua?: string;
  device?: string;
}) {
  const emailLower = params.email.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email: emailLower } });

  if (!user) {
    await prisma.loginHistory.create({
      data: {
        email: emailLower,
        ip: params.ip ?? null,
        ua: params.ua ?? null,
        success: false,
        reason: 'USER_NOT_FOUND',
      },
    });
    throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  if (user.lockedUntil && user.lockedUntil > new Date()) {
    await prisma.loginHistory.create({
      data: {
        userId: user.id,
        email: emailLower,
        ip: params.ip ?? null,
        ua: params.ua ?? null,
        success: false,
        reason: 'ACCOUNT_LOCKED',
      },
    });
    throw new ForbiddenError(
      `Account temporarily locked until ${user.lockedUntil.toISOString()}`,
      'ACCOUNT_LOCKED',
    );
  }

  if (user.status === UserStatus.PENDING) {
    throw new ForbiddenError(
      'Please verify your email address before logging in',
      'EMAIL_NOT_VERIFIED',
    );
  }
  if (user.status !== UserStatus.ACTIVE) {
    throw new ForbiddenError(`Account is ${user.status}`, 'ACCOUNT_INACTIVE');
  }

  const valid = await verifyPassword(user.passwordHash, params.password);
  if (!valid) {
    const nextFailed = user.failedAttempts + 1;
    const lockUntil =
      nextFailed >= 5
        ? new Date(Date.now() + Math.min(2 ** (nextFailed - 5) * 60_000, 30 * 60_000))
        : null;

    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedAttempts: nextFailed,
        lockedUntil: lockUntil,
      },
    });
    await prisma.loginHistory.create({
      data: {
        userId: user.id,
        email: emailLower,
        ip: params.ip ?? null,
        ua: params.ua ?? null,
        success: false,
        reason: lockUntil ? 'LOCKOUT_TRIGGERED' : 'INVALID_PASSWORD',
      },
    });
    throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  let mfaVerifiedAt: Date | null = null;
  let mfaMethod: string | null = null;

  if (user.mfaEnabled) {
    if (!params.mfaCode) {
      const challengeToken = jwt.sign({ purpose: 'MFA_LOGIN' }, env.JWT_ACCESS_SECRET, {
        subject: user.id,
        expiresIn: '5m',
      });
      return {
        mfaRequired: true as const,
        mfaChallengeToken: challengeToken,
      };
    }

    const method = await verifyMfaCodeForUser(user, params.mfaCode);
    if (!method) {
      await prisma.loginHistory.create({
        data: {
          userId: user.id,
          email: emailLower,
          ip: params.ip ?? null,
          ua: params.ua ?? null,
          success: false,
          reason: 'INVALID_MFA_CODE',
        },
      });
      throw new UnauthorizedError('Invalid MFA code', 'INVALID_MFA_CODE');
    }
    mfaVerifiedAt = new Date();
    mfaMethod = method;
  }

  await prisma.user.update({
    where: { id: user.id },
    data: {
      failedAttempts: 0,
      lockedUntil: null,
      lastLoginAt: new Date(),
    },
  });

  const tokens = await issueSessionTokens({
    user: { id: user.id, role: user.role, facilityId: user.facilityId },
    ip: params.ip,
    ua: params.ua,
    device: params.device,
    mfaVerifiedAt,
  });

  await prisma.loginHistory.create({
    data: {
      userId: user.id,
      email: emailLower,
      ip: params.ip ?? null,
      ua: params.ua ?? null,
      success: true,
      mfaMethod,
    },
  });

  return {
    mfaRequired: false as const,
    mfaSetupRequired: user.role !== Role.PATIENT && !user.mfaEnabled,
    ...tokens,
    user: {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      facilityId: user.facilityId,
      mfaEnabled: user.mfaEnabled,
      identityId: tokens.identityId,
    },
  };
}

export async function completeMfaLogin(params: {
  mfaChallengeToken: string;
  code: string;
  ip?: string;
  ua?: string;
  device?: string;
}) {
  let decoded: { sub: string; purpose: string };
  try {
    decoded = jwt.verify(params.mfaChallengeToken, env.JWT_ACCESS_SECRET) as {
      sub: string;
      purpose: string;
    };
  } catch {
    throw new UnauthorizedError('Invalid or expired MFA challenge token');
  }
  if (decoded.purpose !== 'MFA_LOGIN') {
    throw new UnauthorizedError('Invalid challenge token purpose');
  }

  const user = await prisma.user.findUnique({ where: { id: decoded.sub } });
  if (!user || user.status !== UserStatus.ACTIVE) {
    throw new UnauthorizedError('Account not available');
  }

  const method = await verifyMfaCodeForUser(user, params.code);
  if (!method) {
    throw new UnauthorizedError('Invalid MFA code', 'INVALID_MFA_CODE');
  }

  const now = new Date();
  await prisma.user.update({
    where: { id: user.id },
    data: { failedAttempts: 0, lockedUntil: null, lastLoginAt: now },
  });

  const tokens = await issueSessionTokens({
    user: { id: user.id, role: user.role, facilityId: user.facilityId },
    ip: params.ip,
    ua: params.ua,
    device: params.device,
    mfaVerifiedAt: now,
  });

  await prisma.loginHistory.create({
    data: {
      userId: user.id,
      email: user.email,
      ip: params.ip ?? null,
      ua: params.ua ?? null,
      success: true,
      mfaMethod: method,
    },
  });

  return {
    ...tokens,
    user: {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      facilityId: user.facilityId,
      mfaEnabled: user.mfaEnabled,
      identityId: tokens.identityId,
    },
  };
}

/**
 * Rotates refresh token and detects token reuse across the session family.
 */
export async function rotateRefreshSession(params: {
  refreshToken: string;
  ip?: string;
  ua?: string;
}) {
  let decoded: { sub: string; sid: string; fid: string };
  try {
    decoded = jwt.verify(params.refreshToken, env.JWT_REFRESH_SECRET) as {
      sub: string;
      sid: string;
      fid: string;
    };
  } catch {
    throw new UnauthorizedError('Invalid or expired refresh token');
  }

  const session = await prisma.session.findUnique({
    where: { id: decoded.sid },
    include: { user: true },
  });
  if (!session) {
    throw new UnauthorizedError('Session not found');
  }

  const presentedHash = sha256Hex(params.refreshToken);
  if (session.revokedAt !== null || session.tokenHash !== presentedHash) {
    // Reuse detected! Revoke entire family
    if (session.familyId) {
      await prisma.session.updateMany({
        where: { familyId: session.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    throw new UnauthorizedError(
      'Refresh token reuse detected; session family revoked',
      'TOKEN_REUSE',
    );
  }

  if (session.expiresAt <= new Date() || session.user.status !== UserStatus.ACTIVE) {
    throw new UnauthorizedError('Session expired or user inactive');
  }

  await prisma.session.update({
    where: { id: session.id },
    data: { revokedAt: new Date() },
  });

  const tokens = await issueSessionTokens({
    user: {
      id: session.user.id,
      role: session.user.role,
      facilityId: session.user.facilityId,
    },
    ip: params.ip ?? session.ip ?? undefined,
    ua: params.ua ?? session.ua ?? undefined,
    device: session.device ?? undefined,
    mfaVerifiedAt: session.mfaVerifiedAt,
    familyId: session.familyId ?? decoded.fid,
  });

  return {
    ...tokens,
    user: {
      id: session.user.id,
      email: session.user.email,
      firstName: session.user.firstName,
      lastName: session.user.lastName,
      role: session.user.role,
      facilityId: session.user.facilityId,
      mfaEnabled: session.user.mfaEnabled,
      identityId: tokens.identityId,
    },
  };
}

export async function logoutSession(sessionId: string): Promise<void> {
  await prisma.session.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function logoutAllSessions(userId: string): Promise<void> {
  await prisma.session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function requestPasswordReset(email: string): Promise<void> {
  const emailLower = email.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email: emailLower } });
  if (!user) return; // Avoid user enumeration

  const rawToken = crypto.randomBytes(32).toString('hex');
  await prisma.verificationToken.create({
    data: {
      userId: user.id,
      email: emailLower,
      type: VerificationTokenType.PASSWORD_RESET,
      tokenHash: sha256Hex(rawToken),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  });

  const resetUrl = buildAppUrl('/reset-password', { token: rawToken });
  await sendMail({
    to: emailLower,
    subject: 'VitaLedger Password Reset',
    text: `Reset your VitaLedger password: ${resetUrl}\n\nReset your password using token: ${rawToken} (valid for 1 hour).`,
    html: renderActionEmailHtml({
      heading: 'Reset your VitaLedger password',
      body: 'We received a request to reset your VitaLedger password. Click below to choose a new password.',
      ctaLabel: 'Reset Password',
      ctaUrl: resetUrl,
      token: rawToken,
      footer: 'This link is valid for 1 hour. If you did not request a reset, you can safely ignore this email.',
    }),
  });
}

export async function resetPasswordWithToken(params: { token: string; newPassword: string }) {
  assertStrongPassword(params.newPassword);
  const tokenHash = sha256Hex(params.token.trim());
  const record = await prisma.verificationToken.findUnique({ where: { tokenHash } });
  if (!record || record.type !== VerificationTokenType.PASSWORD_RESET) {
    throw new BadRequestError('Invalid password reset token');
  }
  if (record.usedAt || record.expiresAt <= new Date() || !record.userId) {
    throw new BadRequestError('Password reset token is expired or already used');
  }

  const passwordHash = await hashPassword(params.newPassword);
  await prisma.$transaction([
    prisma.verificationToken.update({
      where: { id: record.id },
      data: { usedAt: new Date() },
    }),
    prisma.user.update({
      where: { id: record.userId },
      data: { passwordHash, failedAttempts: 0, lockedUntil: null },
    }),
    prisma.session.updateMany({
      where: { userId: record.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);

  return { reset: true };
}

export async function changePassword(params: {
  userId: string;
  currentPassword: string;
  newPassword: string;
}) {
  assertStrongPassword(params.newPassword);
  const user = await prisma.user.findUnique({ where: { id: params.userId } });
  if (!user) throw new NotFoundError('User not found');

  const valid = await argon2.verify(user.passwordHash, params.currentPassword);
  if (!valid) {
    throw new UnauthorizedError('Current password is incorrect');
  }

  const nextHash = await hashPassword(params.newPassword);
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: nextHash },
  });
  return { changed: true };
}

export async function setupTotpMfa(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new NotFoundError('User not found');

  const secret = authenticator.generateSecret();
  const otpauthUrl = authenticator.keyuri(user.email, 'VitaLedger', secret);
  const qrDataUrl = await QRCode.toDataURL(otpauthUrl);
  const encrypted = encryptSecret(secret);

  await prisma.user.update({
    where: { id: userId },
    data: { mfaSecretEnc: JSON.stringify(encrypted) },
  });

  return {
    secret,
    otpauthUrl,
    qrDataUrl,
  };
}

export async function enableTotpMfa(params: { userId: string; sessionId: string; code: string }) {
  const user = await prisma.user.findUnique({ where: { id: params.userId } });
  if (!user || !user.mfaSecretEnc) {
    throw new BadRequestError('MFA setup must be initiated first');
  }
  const secret = decryptSecretString(
    JSON.parse(user.mfaSecretEnc) as {
      wrappedKey: string;
      iv: string;
      authTag: string;
      kekVersion: number;
    },
  );
  if (!authenticator.check(params.code.trim(), secret)) {
    throw new BadRequestError('Invalid TOTP code');
  }

  const backupCodes = Array.from({ length: 8 }, () =>
    crypto.randomBytes(5).toString('hex').toUpperCase(),
  );
  const backupHashes = backupCodes.map((c) => sha256Hex(c));
  const now = new Date();

  await prisma.$transaction([
    prisma.user.update({
      where: { id: params.userId },
      data: {
        mfaEnabled: true,
        mfaBackupCodesHash: backupHashes,
      },
    }),
    prisma.session.update({
      where: { id: params.sessionId },
      data: { mfaVerifiedAt: now },
    }),
  ]);

  return { enabled: true, backupCodes };
}

export async function verifyMfaStepUp(params: { userId: string; sessionId: string; code: string }) {
  const user = await prisma.user.findUnique({ where: { id: params.userId } });
  if (!user || !user.mfaEnabled) {
    throw new BadRequestError('MFA is not enabled on this account');
  }
  const method = await verifyMfaCodeForUser(user, params.code);
  if (!method) {
    throw new UnauthorizedError('Invalid MFA code', 'INVALID_MFA_CODE');
  }
  const now = new Date();
  await prisma.session.update({
    where: { id: params.sessionId },
    data: { mfaVerifiedAt: now },
  });
  return { verified: true, method, mfaVerifiedAt: now.toISOString() };
}

export async function sendEmailOtpFallback(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new NotFoundError('User not found');

  const otp = String(crypto.randomInt(100_000, 999_999));
  await prisma.verificationToken.create({
    data: {
      userId: user.id,
      email: user.email,
      type: VerificationTokenType.EMAIL_OTP,
      tokenHash: sha256Hex(otp),
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    },
  });

  await sendMail({
    to: user.email,
    subject: 'VitaLedger One-Time MFA Code',
    text: `Your VitaLedger one-time verification code is: ${otp} (expires in 10 minutes).`,
  });

  return { sent: true };
}

export async function listUserSessions(userId: string) {
  return prisma.session.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      device: true,
      ip: true,
      ua: true,
      mfaVerifiedAt: true,
      expiresAt: true,
      revokedAt: true,
      createdAt: true,
    },
  });
}

export async function revokeUserSession(userId: string, sessionId: string) {
  const session = await prisma.session.findUnique({ where: { id: sessionId } });
  if (!session || session.userId !== userId) {
    throw new NotFoundError('Session not found');
  }
  await prisma.session.update({
    where: { id: sessionId },
    data: { revokedAt: new Date() },
  });
  return { revoked: true };
}

export async function listLoginHistory(userId: string) {
  return prisma.loginHistory.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
}
