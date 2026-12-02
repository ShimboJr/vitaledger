import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env.js';
import { openApiSpec } from './docs/openapi.js';
import { ForbiddenError } from './errors/AppError.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { generalRateLimiter } from './middleware/rateLimiter.js';
import { httpLoggerMiddleware, requestIdMiddleware } from './middleware/requestId.js';
import { adminRouter } from './routes/admin.routes.js';
import { auditRouter } from './routes/audit.routes.js';
import { authRouter } from './routes/auth.routes.js';
import { certificateRouter } from './routes/certificate.routes.js';
import { consentRouter } from './routes/consent.routes.js';
import { documentRouter } from './routes/document.routes.js';
import { encounterRouter } from './routes/encounter.routes.js';
import { erasureRouter } from './routes/erasure.routes.js';
import { explorerRouter } from './routes/explorer.routes.js';
import { fhirRouter, interopRouter } from './routes/fhir.routes.js';
import { healthRouter } from './routes/health.routes.js';
import { labRouter } from './routes/lab.routes.js';
import { lookupRouter } from './routes/lookup.routes.js';
import { notificationRouter } from './routes/notification.routes.js';
import { patientRouter } from './routes/patient.routes.js';
import { pharmacyRouter } from './routes/pharmacy.routes.js';
import { publicRouter } from './routes/public.routes.js';
import { recordRouter } from './routes/record.routes.js';
import { reportsRouter } from './routes/reports.routes.js';
import { schedulingRouter } from './routes/scheduling.routes.js';
import { shareLinkRouter } from './routes/sharelink.routes.js';
import { walletRouter } from './routes/wallet.routes.js';

export function createApp(): Express {
  const app = express();
  app.set('trust proxy', 1);

  app.use(requestIdMiddleware);
  app.use(httpLoggerMiddleware);
  app.use(
    helmet({
      contentSecurityPolicy: false,
    }),
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (env.CORS_ORIGINS.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new ForbiddenError(`Origin ${origin} not allowed by CORS`));
      },
      credentials: true,
    }),
  );

  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());
  app.use(generalRateLimiter);

  // OpenAPI documentation
  app.get('/docs.json', (_req, res) => {
    res.status(200).json(openApiSpec);
  });
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

  // Health & Readiness
  app.use(healthRouter);

  // Unauthenticated public verification, emergency QR, and share-link routes
  app.use('/public', publicRouter);

  // Consent-gated FHIR R4 interoperability read endpoints
  app.use('/fhir', fhirRouter);

  // Core & Clinical API v1 routes
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/wallets', walletRouter);
  app.use('/api/v1/patients', patientRouter);
  app.use('/api/v1/records', recordRouter);
  app.use('/api/v1/encounters', encounterRouter);
  app.use('/api/v1/lookups', lookupRouter);
  app.use('/api/v1/pharmacy', pharmacyRouter);
  app.use('/api/v1/lab', labRouter);
  app.use('/api/v1/documents', documentRouter);
  app.use('/api/v1/certificates', certificateRouter);
  app.use('/api/v1/share-links', shareLinkRouter);
  app.use('/api/v1/notifications', notificationRouter);
  app.use('/api/v1/erasure-requests', erasureRouter);
  app.use('/api/v1/interop', interopRouter);
  app.use('/api/v1/reports', reportsRouter);
  app.use('/api/v1/admin', adminRouter);
  app.use('/api/v1/explorer', explorerRouter);
  app.use('/api/v1/consents', consentRouter);
  app.use('/api/v1', schedulingRouter);
  app.use('/api/v1', auditRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
