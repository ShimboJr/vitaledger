import type { Role } from '@vitaledger/shared';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId?: string;
      validatedQuery?: unknown;
      auth?: {
        userId: string;
        sessionId: string;
        role: Role;
        facilityId: string | null;
        identityId: string | null;
        mfaVerifiedAt: Date | null;
      };
    }
  }
}

export {};
