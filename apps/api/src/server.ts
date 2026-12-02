import http from 'node:http';
import cron from 'node-cron';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { prisma } from './config/prisma.js';
import { createApp } from './app.js';
import { executeIntegrityScanAndAlert } from './services/admin.service.js';
import { buildAndAnchorAuditBatch } from './services/audit.service.js';
import { chainService } from './services/chain.service.js';
import { attachSocketServer } from './services/notification.service.js';
import { sendUpcomingAppointmentReminders } from './services/scheduling.service.js';
import { processDueWalletRecoveries } from './services/wallet.service.js';

export function startBackgroundJobs() {
  const tasks = [
    cron.schedule('*/1 * * * *', () => {
      void chainService.processPendingJobs(20).catch((err: unknown) => {
        logger.error({ err }, 'ChainJob worker cron failed');
      });
    }),
    cron.schedule(env.RECONCILE_CRON, () => {
      void chainService.reconcileEvents().catch((err: unknown) => {
        logger.error({ err }, 'Chain event reconciliation cron failed');
      });
    }),
    cron.schedule(env.AUDIT_BATCH_CRON, () => {
      void buildAndAnchorAuditBatch().catch((err: unknown) => {
        logger.error({ err }, 'Audit batch cron failed');
      });
    }),
    cron.schedule(env.RECOVERY_CRON, () => {
      void processDueWalletRecoveries().catch((err: unknown) => {
        logger.error({ err }, 'Wallet recovery cron failed');
      });
    }),
    cron.schedule('*/15 * * * *', () => {
      void sendUpcomingAppointmentReminders().catch((err: unknown) => {
        logger.error({ err }, 'Appointment reminders cron failed');
      });
    }),
    cron.schedule('0 2 * * *', () => {
      void executeIntegrityScanAndAlert(250).catch((err: unknown) => {
        logger.error({ err }, 'Nightly integrity scan cron failed');
      });
    }),
  ];
  return () => {
    for (const task of tasks) {
      task.stop();
    }
  };
}

function bootstrap(): void {
  const app = createApp();
  const server = http.createServer(app);
  const io = attachSocketServer(server);
  const stopJobs = startBackgroundJobs();

  server.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, 'VitaLedger API server listening');
  });

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'Shutting down VitaLedger API server...');
    stopJobs();
    void io.close();
    server.close(() => {
      void prisma.$disconnect().finally(() => {
        process.exit(0);
      });
    });
  };

  process.on('SIGINT', () => {
    shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    shutdown('SIGTERM');
  });
}

bootstrap();
