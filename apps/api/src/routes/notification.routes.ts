import type { Request, Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as notificationService from '../services/notification.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';
import { getAuth, getParam } from '../utils/http.js';

export const notificationRouter = createAsyncRouter();

notificationRouter.get('/', requireAuth, async (req: Request, res: Response) => {
  const unreadOnly = req.query.unreadOnly === 'true';
  const items = await notificationService.listUserNotifications(getAuth(req).userId, unreadOnly);
  res.status(200).json({ items });
});

notificationRouter.post('/:notificationId/read', requireAuth, async (req: Request, res: Response) => {
  const result = await notificationService.markNotificationRead(
    getAuth(req).userId,
    getParam(req, 'notificationId'),
  );
  res.status(200).json({ updated: result.count });
});

notificationRouter.post('/read-all', requireAuth, async (req: Request, res: Response) => {
  const result = await notificationService.markAllNotificationsRead(getAuth(req).userId);
  res.status(200).json({ updated: result.count });
});

