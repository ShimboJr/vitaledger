import type { Request, Response } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import {
  ChainJobStatus,
  FacilityStatus,
  type Prisma,
  Regulator,
  VerificationTokenType,
  WalletRecoveryStatus,
} from '@prisma/client';
import { CreateFacilityDtoSchema, Role } from '@vitaledger/shared';
import { env } from '../config/env.js';
import { sendMail } from '../config/mailer.js';
import { prisma } from '../config/prisma.js';
import { BadRequestError, NotFoundError } from '../errors/AppError.js';
import { auditMiddleware } from '../middleware/audit.js';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission, requireRole } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import * as adminService from '../services/admin.service.js';
import { chainService } from '../services/chain.service.js';
import { dispatchNotification } from '../services/notification.service.js';
import { approveWalletRecovery } from '../services/wallet.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';
import { getAuth, getParam } from '../utils/http.js';

export const adminRouter = createAsyncRouter();

const CONTRACT_NAME_SCHEMA = z.enum([
  'IdentityRegistry',
  'ProviderRegistry',
  'PatientRegistry',
  'RecordRegistry',
  'ConsentManager',
  'AccessAudit',
]);

// Facilities CRUD & Approval
adminRouter.post(
  '/facilities',
  requireAuth,
  requireRole(Role.SUPER_ADMIN),
  requirePermission('facility:manage'),
  auditMiddleware('ADMIN_FACILITY_CREATE'),
  validateBody(CreateFacilityDtoSchema),
  async (req: Request, res: Response) => {
    const body = req.body as z.infer<typeof CreateFacilityDtoSchema>;
    const facility = await adminService.createFacility(body);
    res.status(201).json({ facility });
  },
);

adminRouter.get(
  '/facilities',
  requireAuth,
  requireRole(Role.SUPER_ADMIN, Role.FACILITY_ADMIN, Role.AUDITOR),
  async (_req: Request, res: Response) => {
    const items = await adminService.listFacilities();
    res.status(200).json({ items });
  },
);

adminRouter.patch(
  '/facilities/:facilityId',
  requireAuth,
  requireRole(Role.SUPER_ADMIN, Role.FACILITY_ADMIN),
  requirePermission('facility:manage'),
  validateBody(
    z.object({
      name: z.string().min(2).max(160).optional(),
      address: z.string().min(2).max(300).optional(),
      phone: z.string().min(5).max(30).optional(),
      email: z.string().email().optional(),
      status: z.nativeEnum(FacilityStatus).optional(),
    }),
  ),
  async (req: Request, res: Response) => {
    const facility = await adminService.updateFacility(
      getParam(req, 'facilityId'),
      req.body as {
        name?: string;
        address?: string;
        phone?: string;
        email?: string;
        status?: FacilityStatus;
      },
    );
    res.status(200).json({ facility });
  },
);

adminRouter.post(
  '/facilities/:facilityId/approve',
  requireAuth,
  requireRole(Role.SUPER_ADMIN),
  requirePermission('facility:manage'),
  auditMiddleware('ADMIN_FACILITY_APPROVE'),
  async (req: Request, res: Response) => {
    const facility = await adminService.approveFacility(getParam(req, 'facilityId'));
    res.status(200).json({ facility });
  },
);

// Departments CRUD
adminRouter.post(
  '/facilities/:facilityId/departments',
  requireAuth,
  requireRole(Role.SUPER_ADMIN, Role.FACILITY_ADMIN),
  requirePermission('facility:manage'),
  validateBody(z.object({ name: z.string().min(2).max(120), code: z.string().min(2).max(30) })),
  async (req: Request, res: Response) => {
    const body = req.body as { name: string; code: string };
    const department = await adminService.createDepartment({
      facilityId: getParam(req, 'facilityId'),
      name: body.name,
      code: body.code,
    });
    res.status(201).json({ department });
  },
);

adminRouter.get(
  '/facilities/:facilityId/departments',
  requireAuth,
  async (req: Request, res: Response) => {
    const items = await adminService.listDepartments(getParam(req, 'facilityId'));
    res.status(200).json({ items });
  },
);

// Staff listing & disable
adminRouter.get(
  '/staff',
  requireAuth,
  requireRole(Role.SUPER_ADMIN, Role.FACILITY_ADMIN),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const facilityId = auth.role === Role.FACILITY_ADMIN ? auth.facilityId : null;
    const items = await adminService.listStaff(facilityId);
    res.status(200).json({ items });
  },
);

adminRouter.post(
  '/staff/:userId/disable',
  requireAuth,
  requireRole(Role.SUPER_ADMIN, Role.FACILITY_ADMIN),
  requirePermission('facility:manage'),
  auditMiddleware('ADMIN_STAFF_DISABLE'),
  async (req: Request, res: Response) => {
    const user = await adminService.disableStaffUser(getParam(req, 'userId'));
    res.status(200).json({ user });
  },
);

// Practitioner licence verification & on-chain suspension
adminRouter.post(
  '/practitioners/:practitionerId/verify',
  requireAuth,
  requireRole(Role.SUPER_ADMIN, Role.FACILITY_ADMIN),
  requirePermission('facility:manage'),
  auditMiddleware('ADMIN_PRACTITIONER_VERIFY'),
  validateBody(
    z.object({
      regulator: z.nativeEnum(Regulator).optional(),
      licenceNumber: z.string().min(4).max(40).optional(),
    }),
  ),
  async (req: Request, res: Response) => {
    const body = req.body as { regulator?: Regulator; licenceNumber?: string };
    const result = await adminService.verifyPractitionerLicence({
      practitionerId: getParam(req, 'practitionerId'),
      regulator: body.regulator,
      licenceNumber: body.licenceNumber,
    });
    res.status(200).json(result);
  },
);

adminRouter.post(
  '/practitioners/:practitionerId/suspend',
  requireAuth,
  requireRole(Role.SUPER_ADMIN, Role.FACILITY_ADMIN),
  requirePermission('facility:manage'),
  auditMiddleware('ADMIN_PRACTITIONER_SUSPEND'),
  async (req: Request, res: Response) => {
    const practitioner = await adminService.setPractitionerSuspension({
      practitionerId: getParam(req, 'practitionerId'),
      suspend: true,
    });
    res.status(200).json({ practitioner });
  },
);

adminRouter.post(
  '/practitioners/:practitionerId/reactivate',
  requireAuth,
  requireRole(Role.SUPER_ADMIN, Role.FACILITY_ADMIN),
  requirePermission('facility:manage'),
  auditMiddleware('ADMIN_PRACTITIONER_REACTIVATE'),
  async (req: Request, res: Response) => {
    const practitioner = await adminService.setPractitionerSuspension({
      practitionerId: getParam(req, 'practitionerId'),
      suspend: false,
    });
    res.status(200).json({ practitioner });
  },
);

// Wallet recovery approval queue (zero clinical content)
adminRouter.get(
  '/wallet-recoveries',
  requireAuth,
  requireRole(Role.SUPER_ADMIN, Role.FACILITY_ADMIN),
  requirePermission('wallet:recovery_approve'),
  async (req: Request, res: Response) => {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const items = await adminService.listWalletRecoveryQueue(status);
    res.status(200).json({ items });
  },
);

adminRouter.post(
  '/wallet-recoveries/:requestId/approve',
  requireAuth,
  requireRole(Role.SUPER_ADMIN, Role.FACILITY_ADMIN),
  requirePermission('wallet:recovery_approve'),
  auditMiddleware('ADMIN_WALLET_RECOVERY_APPROVE'),
  async (req: Request, res: Response) => {
    const result = await approveWalletRecovery({
      adminUserId: getAuth(req).userId,
      requestId: getParam(req, 'requestId'),
    });
    res.status(200).json(result);
  },
);

// Contract pause / unpause for all 6 smart contracts
adminRouter.get(
  '/contracts',
  requireAuth,
  requireRole(Role.SUPER_ADMIN, Role.AUDITOR),
  async (_req: Request, res: Response) => {
    const contracts = await adminService.listContractStates();
    res.status(200).json({ contracts });
  },
);

adminRouter.post(
  '/contracts/:contractName/pause',
  requireAuth,
  requireRole(Role.SUPER_ADMIN),
  requirePermission('admin:contracts'),
  auditMiddleware('ADMIN_CONTRACT_PAUSE'),
  async (req: Request, res: Response) => {
    const name = CONTRACT_NAME_SCHEMA.parse(getParam(req, 'contractName'));
    const result = await adminService.setContractPauseState(name, true);
    res.status(200).json(result);
  },
);

adminRouter.post(
  '/contracts/:contractName/unpause',
  requireAuth,
  requireRole(Role.SUPER_ADMIN),
  requirePermission('admin:contracts'),
  auditMiddleware('ADMIN_CONTRACT_UNPAUSE'),
  async (req: Request, res: Response) => {
    const name = CONTRACT_NAME_SCHEMA.parse(getParam(req, 'contractName'));
    const result = await adminService.setContractPauseState(name, false);
    res.status(200).json(result);
  },
);

// On-demand Integrity Scan (creates TamperAlerts and notifies auditors)
adminRouter.post(
  '/integrity-scan',
  requireAuth,
  requireRole(Role.SUPER_ADMIN, Role.AUDITOR),
  auditMiddleware('ADMIN_INTEGRITY_SCAN'),
  async (req: Request, res: Response) => {
    const limit = req.query.limit ? Math.min(Math.max(Number(req.query.limit), 1), 500) : 100;
    const summary = await adminService.executeIntegrityScanAndAlert(limit);
    res.status(200).json(summary);
  },
);

// Reject Wallet Recovery Request (metadata-only, zero clinical content)
adminRouter.post(
  '/wallet-recoveries/:requestId/reject',
  requireAuth,
  requireRole(Role.SUPER_ADMIN, Role.FACILITY_ADMIN),
  requirePermission('wallet:recovery_approve'),
  auditMiddleware('ADMIN_WALLET_RECOVERY_REJECT'),
  validateBody(z.object({ reason: z.string().min(3).max(300).optional() })),
  async (req: Request, res: Response) => {
    const requestId = getParam(req, 'requestId');
    const existing = await prisma.walletRecoveryRequest.findUnique({ where: { id: requestId } });
    if (!existing) throw new NotFoundError('Wallet recovery request not found');
    if (existing.status !== WalletRecoveryStatus.PENDING && existing.status !== WalletRecoveryStatus.APPROVED) {
      throw new BadRequestError(`Cannot reject recovery in status ${existing.status}`);
    }
    const updated = await prisma.walletRecoveryRequest.update({
      where: { id: existing.id },
      data: {
        status: WalletRecoveryStatus.REJECTED,
        approvedById: getAuth(req).userId,
        approvedAt: new Date(),
      },
    });
    await dispatchNotification({
      userId: existing.requestedBy,
      template: 'ACCESS_ALERT',
      vars: { action: 'WALLET_RECOVERY_REJECTED' },
      channels: ['IN_APP', 'EMAIL'],
      data: { recoveryRequestId: existing.id },
    });
    res.status(200).json({ recovery: updated });
  },
);

// Resend staff invite link
adminRouter.post(
  '/staff/:userId/resend-invite',
  requireAuth,
  requireRole(Role.SUPER_ADMIN, Role.FACILITY_ADMIN),
  requirePermission('staff:invite'),
  auditMiddleware('ADMIN_STAFF_RESEND_INVITE'),
  async (req: Request, res: Response) => {
    const user = await prisma.user.findUnique({ where: { id: getParam(req, 'userId') } });
    if (!user) throw new NotFoundError('Staff user not found');
    const rawToken = crypto.randomBytes(24).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    await prisma.verificationToken.create({
      data: {
        userId: user.id,
        email: user.email,
        type: VerificationTokenType.STAFF_INVITE,
        tokenHash,
        expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
      },
    });
    const inviteUrl = `${env.APP_ORIGIN}/accept-invite?token=${rawToken}`;
    await sendMail({
      to: user.email,
      subject: 'VitaLedger Staff Invitation Reminder',
      text: `Activate your VitaLedger account: ${inviteUrl}`,
    });
    res.status(200).json({
      resent: true,
      ...(env.NODE_ENV !== 'production' ? { inviteToken: rawToken } : {}),
    });
  },
);

// Facility Admin Staff Audit Log (zero clinical content)
adminRouter.get(
  '/facility-audit',
  requireAuth,
  requireRole(Role.FACILITY_ADMIN, Role.SUPER_ADMIN),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const facilityId = auth.role === Role.FACILITY_ADMIN ? auth.facilityId : null;
    const staffIds = facilityId
      ? (
          await prisma.user.findMany({
            where: { facilityId, role: { not: Role.PATIENT } },
            select: { id: true },
          })
        ).map((u) => u.id)
      : null;

    const logs = await prisma.accessLog.findMany({
      where: staffIds ? { actorId: { in: staffIds } } : {},
      select: {
        seq: true,
        actorId: true,
        actorIdentityId: true,
        action: true,
        outcome: true,
        signerAddress: true,
        createdAt: true,
        actor: { select: { firstName: true, lastName: true, role: true, email: true } },
      },
      orderBy: { seq: 'desc' },
      take: 100,
    });
    res.status(200).json({ logs });
  },
);

// Facility & System Settings
adminRouter.get(
  '/settings',
  requireAuth,
  requireRole(Role.FACILITY_ADMIN, Role.SUPER_ADMIN),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const key =
      auth.role === Role.FACILITY_ADMIN && auth.facilityId
        ? `facility:${auth.facilityId}:settings`
        : 'platform:settings';
    const row = await prisma.setting.findUnique({ where: { key } });
    res.status(200).json({ key, value: row?.value ?? {} });
  },
);

adminRouter.put(
  '/settings',
  requireAuth,
  requireRole(Role.FACILITY_ADMIN, Role.SUPER_ADMIN),
  auditMiddleware('ADMIN_SETTINGS_UPDATE'),
  validateBody(z.object({ value: z.record(z.unknown()) })),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const key =
      auth.role === Role.FACILITY_ADMIN && auth.facilityId
        ? `facility:${auth.facilityId}:settings`
        : 'platform:settings';
    const body = req.body as { value: Record<string, unknown> };
    const setting = await prisma.setting.upsert({
      where: { key },
      update: { value: body.value as Prisma.InputJsonValue },
      create: { key, value: body.value as Prisma.InputJsonValue },
    });
    res.status(200).json({ key: setting.key, value: setting.value });
  },
);

// Chain Job Queue Monitor & Failed Job Retry
adminRouter.get(
  '/chain-jobs',
  requireAuth,
  requireRole(Role.SUPER_ADMIN, Role.AUDITOR),
  async (req: Request, res: Response) => {
    const statusParam = typeof req.query.status === 'string' ? req.query.status : undefined;
    const status =
      statusParam && statusParam in ChainJobStatus ? (statusParam as ChainJobStatus) : undefined;
    const items = await prisma.chainJob.findMany({
      where: status ? { status } : {},
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.status(200).json({ items });
  },
);

adminRouter.post(
  '/chain-jobs/:jobId/retry',
  requireAuth,
  requireRole(Role.SUPER_ADMIN),
  requirePermission('admin:contracts'),
  auditMiddleware('ADMIN_CHAIN_JOB_RETRY'),
  async (req: Request, res: Response) => {
    const job = await prisma.chainJob.findUnique({ where: { id: getParam(req, 'jobId') } });
    if (!job) throw new NotFoundError('Chain job not found');
    if (job.txHash && job.blockNumber !== null) {
      const restored = await prisma.chainJob.update({
        where: { id: job.id },
        data: { status: ChainJobStatus.CONFIRMED, error: null },
      });
      res.status(200).json({ job: restored });
      return;
    }
    const updated = await prisma.chainJob.update({
      where: { id: job.id },
      data: {
        status: ChainJobStatus.PENDING,
        attempts: 0,
        nextRunAt: new Date(),
        error: null,
      },
    });
    await chainService.processPendingJobs(5);
    res.status(200).json({ job: updated });
  },
);

// System Info: IdentityRegistry settings, Relayer balance, and Read-Only Env Feature Flags
adminRouter.get(
  '/system-info',
  requireAuth,
  requireRole(Role.SUPER_ADMIN, Role.AUDITOR, Role.FACILITY_ADMIN),
  async (_req: Request, res: Response) => {
    const health = await chainService.getStatus();
    const relayerAddress = health.relayerAddress;
    let maxWalletsOnChain: number | null = null;
    let recoveryDelaySeconds = 48 * 60 * 60;

    const contracts = chainService.getContracts(chainService.getProvider());
    if (contracts) {
      try {
        const mw = (await contracts.identityRegistry.getFunction('maxWallets')()) as bigint;
        maxWalletsOnChain = Number(mw);
      } catch {
        maxWalletsOnChain = null;
      }
      try {
        const rd = (await contracts.identityRegistry.getFunction('RECOVERY_DELAY')()) as bigint;
        recoveryDelaySeconds = Number(rd);
      } catch {
        recoveryDelaySeconds = 48 * 60 * 60;
      }
    }

    res.status(200).json({
      chain: health,
      relayerAddress,
      identityRegistry: {
        maxWalletsPerIdentity: maxWalletsOnChain ?? env.MAX_WALLETS_PER_IDENTITY,
        recoveryDelaySeconds,
      },
      featureFlags: {
        FEATURE_EXTERNAL_WALLETS: {
          enabled: env.FEATURE_EXTERNAL_WALLETS,
          readOnly: true,
          source: 'ENVIRONMENT',
          description:
            'Controls visibility of MetaMask / EIP-1193 external wallet linking and signing in the web client. Schema, smart contracts, API endpoints, and signer abstraction remain active regardless of flag state.',
        },
      },
    });
  },
);
