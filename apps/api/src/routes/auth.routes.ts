import type { Request, Response } from 'express';
import { z } from 'zod';
import { RoleSchema, RegulatorSchema } from '@vitaledger/shared';
import { env } from '../config/env.js';
import { UnauthorizedError } from '../errors/AppError.js';
import { requireAuth } from '../middleware/auth.js';
import { authRateLimiter } from '../middleware/rateLimiter.js';
import { requirePermission } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import * as authService from '../services/auth.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';
import { getAuth, getParam } from '../utils/http.js';

export const authRouter = createAsyncRouter();
authRouter.use(authRateLimiter);

const REFRESH_COOKIE_NAME = 'vitaledger_refresh';

function setRefreshCookie(res: Response, refreshToken: string, expiresAt: Date): void {
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: env.cookieSameSite,
    partitioned: env.cookieSameSite === 'none',
    path: '/api/v1/auth',
    expires: expiresAt,
  });
}

function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: env.cookieSameSite,
    partitioned: env.cookieSameSite === 'none',
    path: '/api/v1/auth',
  });
}

const registerPatientSchema = z.object({
  email: z.string().email(),
  password: z.string().min(10).max(128),
  firstName: z.string().min(1).max(80),
  lastName: z.string().min(1).max(80),
  dob: z.string().datetime(),
  sex: z.enum(['MALE', 'FEMALE', 'OTHER', 'UNKNOWN']),
  phone: z.string().min(5).max(30).optional(),
  address: z.string().max(300).optional(),
  bloodGroup: z.string().max(10).optional(),
  genotype: z.string().max(10).optional(),
});

authRouter.post(
  '/register',
  validateBody(registerPatientSchema),
  async (req: Request, res: Response) => {
    const body = req.body as z.infer<typeof registerPatientSchema>;
    const result = await authService.registerPatientSelf({
      ...body,
      dob: new Date(body.dob),
    });
    res.status(201).json(result);
  },
);

const verifyEmailSchema = z.object({
  token: z.string().min(10),
});

authRouter.post(
  '/verify-email',
  validateBody(verifyEmailSchema),
  async (req: Request, res: Response) => {
    const { token } = req.body as z.infer<typeof verifyEmailSchema>;
    const result = await authService.verifyEmailToken(token);
    res.status(200).json(result);
  },
);

const staffInviteSchema = z.object({
  email: z.string().email(),
  firstName: z.string().min(1).max(80),
  lastName: z.string().min(1).max(80),
  role: RoleSchema,
  facilityId: z.string().uuid(),
  departmentId: z.string().uuid().optional(),
  regulator: RegulatorSchema.optional(),
  licenceNumber: z.string().min(3).max(60).optional(),
  specialty: z.string().min(2).max(100).optional(),
});

authRouter.post(
  '/staff/invite',
  requireAuth,
  requirePermission('staff:invite'),
  validateBody(staffInviteSchema),
  async (req: Request, res: Response) => {
    const body = req.body as z.infer<typeof staffInviteSchema>;
    const auth = getAuth(req);
    const result = await authService.inviteStaffMember({
      ...body,
      invitedByUserId: auth.userId,
      inviterRole: auth.role,
      inviterFacilityId: auth.facilityId,
    });
    res.status(201).json(result);
  },
);

const acceptInviteSchema = z.object({
  token: z.string().min(10),
  password: z.string().min(10).max(128),
});

authRouter.post(
  '/staff/accept-invite',
  validateBody(acceptInviteSchema),
  async (req: Request, res: Response) => {
    const body = req.body as z.infer<typeof acceptInviteSchema>;
    const result = await authService.acceptStaffInvite(body);
    res.status(201).json(result);
  },
);

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  mfaCode: z.string().min(4).max(16).optional(),
  device: z.string().max(120).optional(),
});

authRouter.post('/login', validateBody(loginSchema), async (req: Request, res: Response) => {
  const body = req.body as z.infer<typeof loginSchema>;
  const result = await authService.loginWithPassword({
    ...body,
    ip: req.ip,
    ua: req.header('user-agent'),
  });

  if (result.mfaRequired) {
    res.status(200).json(result);
    return;
  }

  setRefreshCookie(res, result.refreshToken, result.expiresAt);
  res.status(200).json({
    mfaRequired: false,
    mfaSetupRequired: result.mfaSetupRequired,
    accessToken: result.accessToken,
    sessionId: result.sessionId,
    user: result.user,
  });
});

const mfaLoginSchema = z.object({
  mfaChallengeToken: z.string().min(10),
  code: z.string().min(4).max(16),
  device: z.string().max(120).optional(),
});

authRouter.post('/login/mfa', validateBody(mfaLoginSchema), async (req: Request, res: Response) => {
  const body = req.body as z.infer<typeof mfaLoginSchema>;
  const result = await authService.completeMfaLogin({
    ...body,
    ip: req.ip,
    ua: req.header('user-agent'),
  });
  setRefreshCookie(res, result.refreshToken, result.expiresAt);
  res.status(200).json({
    accessToken: result.accessToken,
    sessionId: result.sessionId,
    user: result.user,
  });
});

authRouter.post('/refresh', async (req: Request, res: Response) => {
  const cookies = req.cookies as Record<string, string | undefined>;
  const refreshToken = cookies[REFRESH_COOKIE_NAME];
  if (!refreshToken) {
    throw new UnauthorizedError('Missing refresh cookie');
  }
  const rotated = await authService.rotateRefreshSession({
    refreshToken,
    ip: req.ip,
    ua: req.header('user-agent'),
  });
  setRefreshCookie(res, rotated.refreshToken, rotated.expiresAt);
  res.status(200).json({
    accessToken: rotated.accessToken,
    sessionId: rotated.sessionId,
    user: rotated.user,
  });
});

authRouter.post('/logout', requireAuth, async (req: Request, res: Response) => {
  await authService.logoutSession(getAuth(req).sessionId);
  clearRefreshCookie(res);
  res.status(200).json({ loggedOut: true });
});

authRouter.post('/logout-all', requireAuth, async (req: Request, res: Response) => {
  await authService.logoutAllSessions(getAuth(req).userId);
  clearRefreshCookie(res);
  res.status(200).json({ loggedOutAll: true });
});

authRouter.post(
  '/change-password',
  requireAuth,
  validateBody(
    z.object({
      currentPassword: z.string().min(1),
      newPassword: z.string().min(10).max(128),
    }),
  ),
  async (req: Request, res: Response) => {
    const body = req.body as { currentPassword: string; newPassword: string };
    const result = await authService.changePassword({
      userId: getAuth(req).userId,
      currentPassword: body.currentPassword,
      newPassword: body.newPassword,
    });
    res.status(200).json(result);
  },
);

authRouter.post(
  '/forgot-password',
  validateBody(z.object({ email: z.string().email() })),
  async (req: Request, res: Response) => {
    const { email } = req.body as { email: string };
    await authService.requestPasswordReset(email);
    res.status(200).json({
      message: 'If an account matches that email, a password reset token has been sent.',
    });
  },
);

authRouter.post(
  '/reset-password',
  validateBody(z.object({ token: z.string().min(10), newPassword: z.string().min(10).max(128) })),
  async (req: Request, res: Response) => {
    const body = req.body as { token: string; newPassword: string };
    const result = await authService.resetPasswordWithToken(body);
    res.status(200).json(result);
  },
);

authRouter.post('/mfa/setup', requireAuth, async (req: Request, res: Response) => {
  const result = await authService.setupTotpMfa(getAuth(req).userId);
  res.status(200).json(result);
});

authRouter.post(
  '/mfa/enable',
  requireAuth,
  validateBody(z.object({ code: z.string().min(6).max(12) })),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const { code } = req.body as { code: string };
    const result = await authService.enableTotpMfa({
      userId: auth.userId,
      sessionId: auth.sessionId,
      code,
    });
    res.status(200).json(result);
  },
);

authRouter.post(
  '/mfa/verify',
  requireAuth,
  validateBody(z.object({ code: z.string().min(4).max(16) })),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const { code } = req.body as { code: string };
    const result = await authService.verifyMfaStepUp({
      userId: auth.userId,
      sessionId: auth.sessionId,
      code,
    });
    res.status(200).json(result);
  },
);

authRouter.post('/mfa/email-otp', requireAuth, async (req: Request, res: Response) => {
  const result = await authService.sendEmailOtpFallback(getAuth(req).userId);
  res.status(200).json(result);
});

authRouter.get('/sessions', requireAuth, async (req: Request, res: Response) => {
  const sessions = await authService.listUserSessions(getAuth(req).userId);
  res.status(200).json({ sessions });
});

authRouter.delete('/sessions/:id', requireAuth, async (req: Request, res: Response) => {
  const result = await authService.revokeUserSession(getAuth(req).userId, getParam(req, 'id'));
  res.status(200).json(result);
});

authRouter.get('/login-history', requireAuth, async (req: Request, res: Response) => {
  const history = await authService.listLoginHistory(getAuth(req).userId);
  res.status(200).json({ history });
});
