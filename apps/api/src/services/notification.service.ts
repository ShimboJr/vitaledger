import type { Server as HttpServer } from 'node:http';
import jwt from 'jsonwebtoken';
import { Server as SocketIOServer } from 'socket.io';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { sendMail } from '../config/mailer.js';
import { prisma } from '../config/prisma.js';

export type NotificationTemplate =
  | 'CONSENT_REQUEST'
  | 'ACCESS_ALERT'
  | 'BREAK_GLASS'
  | 'RESULT_READY'
  | 'CRITICAL_LAB_VALUE'
  | 'APPOINTMENT_REMINDER'
  | 'TAMPER_ALERT'
  | 'WALLET_LINKED'
  | 'WALLET_UNLINKED'
  | 'WALLET_RECOVERY_STARTED'
  | 'LOW_STOCK_ALERT'
  | 'EMERGENCY_PROFILE_VIEWED'
  | 'ERASURE_DECISION';

export interface SmsAdapter {
  sendSms(to: string, message: string): Promise<{ queued: boolean; provider: string }>;
}

export class LoggingSmsAdapter implements SmsAdapter {
  async sendSms(to: string, message: string): Promise<{ queued: boolean; provider: string }> {
    logger.info({ to, preview: message.slice(0, 120) }, 'SMS dispatched (LoggingSmsAdapter)');
    return Promise.resolve({ queued: true, provider: 'logging-stub' });
  }
}

let smsAdapter: SmsAdapter = new LoggingSmsAdapter();
let ioServer: SocketIOServer | null = null;

export function setSmsAdapter(adapter: SmsAdapter): void {
  smsAdapter = adapter;
}

export function attachSocketServer(httpServer: HttpServer): SocketIOServer {
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: env.CORS_ORIGINS,
      credentials: true,
    },
  });

  io.use((socket, next) => {
    try {
      const token =
        (socket.handshake.auth as { token?: string } | undefined)?.token ??
        socket.handshake.headers.authorization?.replace(/^Bearer\s+/i, '');
      if (!token) {
        next(new Error('Authentication token required'));
        return;
      }
      const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as { sub?: string };
      if (!decoded.sub) {
        next(new Error('Invalid token subject'));
        return;
      }
      socket.data = { userId: decoded.sub };
      next();
    } catch {
      next(new Error('Invalid authentication token'));
    }
  });

  io.on('connection', (socket) => {
    const userId = (socket.data as { userId?: string } | undefined)?.userId;
    if (userId) {
      void socket.join(`user:${userId}`);
    }
  });

  ioServer = io;
  return io;
}

export function getSocketServer(): SocketIOServer | null {
  return ioServer;
}

export function renderNotificationTemplate(
  template: NotificationTemplate,
  vars: Record<string, string | number | undefined>,
): { title: string; body: string } {
  switch (template) {
    case 'CONSENT_REQUEST':
      return {
        title: 'New Consent Request',
        body: `${String(vars.requesterName ?? 'A clinician')} requested access to your health records for: ${String(vars.purpose ?? 'clinical care')}.`,
      };
    case 'ACCESS_ALERT':
      return {
        title: 'Health Record Access Alert',
        body: `Your records were accessed (${String(vars.action ?? 'READ')}) by ${String(vars.actorLabel ?? 'an authorised user')}.`,
      };
    case 'BREAK_GLASS':
      return {
        title: 'Emergency Break-Glass Access Invoked',
        body: `Emergency override access was invoked by ${String(vars.actorLabel ?? 'a clinician')}. Reason: ${String(vars.justification ?? 'Emergency care')}.`,
      };
    case 'RESULT_READY':
      return {
        title: 'Laboratory Result Published',
        body: `Your lab result for ${String(vars.testName ?? 'diagnostic test')} is ready and anchored on-chain.`,
      };
    case 'CRITICAL_LAB_VALUE':
      return {
        title: 'CRITICAL Lab Value Alert',
        body: `Critical result flagged for ${String(vars.testName ?? 'lab test')} (order ${String(vars.orderId ?? '')}). Immediate review required.`,
      };
    case 'APPOINTMENT_REMINDER':
      return {
        title: 'Upcoming Appointment Reminder',
        body: `Reminder: You have an appointment scheduled for ${String(vars.scheduledAt ?? 'soon')} at ${String(vars.facilityName ?? 'your clinic')}.`,
      };
    case 'TAMPER_ALERT':
      return {
        title: 'Record Integrity Tamper Alert',
        body: `An integrity mismatch was detected for record ${String(vars.recordId ?? '')}. Immediate audit investigation required.`,
      };
    case 'WALLET_LINKED':
      return {
        title: 'New Wallet Linked to Your Identity',
        body: `Wallet ${String(vars.address ?? '')} was linked to your VitaLedger identity.`,
      };
    case 'WALLET_UNLINKED':
      return {
        title: 'Wallet Unlinked from Your Identity',
        body: `Wallet ${String(vars.address ?? '')} was unlinked from your VitaLedger identity.`,
      };
    case 'WALLET_RECOVERY_STARTED':
      return {
        title: 'Wallet Recovery Timelock Started',
        body: `A wallet recovery request to ${String(vars.newAddress ?? '')} has entered the 48-hour timelock. Contact support immediately if this was not you.`,
      };
    case 'LOW_STOCK_ALERT':
      return {
        title: 'Pharmacy Low Stock Alert',
        body: `Drug ${String(vars.drugName ?? '')} (batch ${String(vars.batchNumber ?? '')}) is at or below reorder threshold (${String(vars.quantity ?? 0)} remaining).`,
      };
    case 'EMERGENCY_PROFILE_VIEWED':
      return {
        title: 'Emergency QR Profile Accessed',
        body: `Your emergency health profile was viewed via QR code at ${String(vars.timestamp ?? new Date().toISOString())}.`,
      };
    case 'ERASURE_DECISION':
      return {
        title: 'Data Erasure / Restriction Update',
        body: `Your ${String(vars.requestType ?? 'privacy')} request has been ${String(vars.decision ?? 'updated')}.`,
      };
  }
}

export async function dispatchNotification(params: {
  userId: string;
  template: NotificationTemplate;
  vars?: Record<string, string | number | undefined>;
  channels?: Array<'IN_APP' | 'EMAIL' | 'SMS'>;
  email?: string;
  phone?: string;
  data?: Record<string, unknown>;
}) {
  const rendered = renderNotificationTemplate(params.template, params.vars ?? {});
  const channels = params.channels ?? ['IN_APP'];

  const notification = await prisma.notification.create({
    data: {
      userId: params.userId,
      type: params.template,
      title: rendered.title,
      message: rendered.body,
      metadata: { channels, ...(params.data ?? {}) },
    },
  });

  if (ioServer) {
    ioServer.to(`user:${params.userId}`).emit('notification', {
      id: notification.id,
      type: notification.type,
      title: notification.title,
      message: notification.message,
      metadata: notification.metadata,
      createdAt: notification.createdAt,
    });
  }

  if (channels.includes('EMAIL')) {
    const targetEmail =
      params.email ??
      (
        await prisma.user.findUnique({
          where: { id: params.userId },
          select: { email: true },
        })
      )?.email;
    if (targetEmail) {
      await sendMail({
        to: targetEmail,
        subject: `[VitaLedger] ${rendered.title}`,
        text: rendered.body,
      }).catch((err: unknown) => {
        logger.warn({ err, userId: params.userId }, 'Notification email send failed');
      });
    }
  }

  if (channels.includes('SMS') && params.phone) {
    await smsAdapter.sendSms(params.phone, `${rendered.title}: ${rendered.body}`).catch(() => {
      // non-fatal
    });
  }

  return notification;
}

export async function listUserNotifications(userId: string, unreadOnly = false) {
  return prisma.notification.findMany({
    where: {
      userId,
      ...(unreadOnly ? { readAt: null } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
}

export async function markNotificationRead(userId: string, notificationId: string) {
  return prisma.notification.updateMany({
    where: { id: notificationId, userId },
    data: { readAt: new Date() },
  });
}

export async function markAllNotificationsRead(userId: string) {
  return prisma.notification.updateMany({
    where: { userId, readAt: null },
    data: { readAt: new Date() },
  });
}
