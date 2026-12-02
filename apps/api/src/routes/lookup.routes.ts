import type { Request, Response } from 'express';
import { prisma } from '../config/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';

export const lookupRouter = createAsyncRouter();

lookupRouter.get('/icd10', requireAuth, async (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const category = typeof req.query.category === 'string' ? req.query.category.trim() : undefined;
  const limit = Math.min(Math.max(Number(req.query.limit ?? 30) || 30, 1), 100);

  const items = await prisma.icd10Code.findMany({
    where: {
      ...(category ? { category: { equals: category, mode: 'insensitive' } } : {}),
      ...(q
        ? {
            OR: [
              { code: { contains: q, mode: 'insensitive' } },
              { description: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    },
    orderBy: { code: 'asc' },
    take: limit,
  });
  res.status(200).json({ items });
});

lookupRouter.get('/loinc', requireAuth, async (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const limit = Math.min(Math.max(Number(req.query.limit ?? 30) || 30, 1), 100);

  const items = await prisma.loincTest.findMany({
    where: q
      ? {
          OR: [
            { code: { contains: q, mode: 'insensitive' } },
            { name: { contains: q, mode: 'insensitive' } },
            { category: { contains: q, mode: 'insensitive' } },
          ],
        }
      : undefined,
    orderBy: { name: 'asc' },
    take: limit,
  });
  res.status(200).json({ items });
});

lookupRouter.get('/drugs', requireAuth, async (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const limit = Math.min(Math.max(Number(req.query.limit ?? 30) || 30, 1), 100);

  const items = await prisma.drugCatalog.findMany({
    where: q
      ? {
          OR: [
            { code: { contains: q, mode: 'insensitive' } },
            { genericName: { contains: q, mode: 'insensitive' } },
            { brandName: { contains: q, mode: 'insensitive' } },
            { atcClass: { contains: q, mode: 'insensitive' } },
          ],
        }
      : undefined,
    orderBy: { genericName: 'asc' },
    take: limit,
  });
  res.status(200).json({ items });
});

lookupRouter.get('/immunizations', requireAuth, async (_req: Request, res: Response) => {
  const items = await prisma.immunizationSchedule.findMany({
    orderBy: [{ targetAgeWeeks: 'asc' }, { vaccineCode: 'asc' }],
  });
  res.status(200).json({ items });
});

/**
 * Authenticated directory of active facilities (with departments) and verified practitioners
 * for patient Consent Grant Wizard and Appointment Booking.
 */
lookupRouter.get('/directory', requireAuth, async (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const facilityId =
    typeof req.query.facilityId === 'string' ? req.query.facilityId.trim() : undefined;

  const [facilities, practitioners] = await Promise.all([
    prisma.facility.findMany({
      where: {
        status: 'ACTIVE',
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { code: { contains: q, mode: 'insensitive' } },
                { state: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        name: true,
        code: true,
        type: true,
        state: true,
        identityId: true,
        departments: { select: { id: true, name: true, code: true } },
      },
      orderBy: { name: 'asc' },
      take: 50,
    }),
    prisma.practitioner.findMany({
      where: {
        verifiedStatus: 'ACTIVE',
        ...(facilityId ? { facilityId } : {}),
        ...(q
          ? {
              OR: [
                { specialty: { contains: q, mode: 'insensitive' } },
                { user: { firstName: { contains: q, mode: 'insensitive' } } },
                { user: { lastName: { contains: q, mode: 'insensitive' } } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        identityId: true,
        regulator: true,
        specialty: true,
        facilityId: true,
        departmentId: true,
        user: { select: { firstName: true, lastName: true, role: true } },
        facility: { select: { id: true, name: true, code: true } },
        department: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    }),
  ]);

  res.status(200).json({
    facilities,
    practitioners: practitioners.map((p) => ({
      id: p.id,
      identityId: p.identityId,
      name: `${p.user.firstName} ${p.user.lastName}`,
      role: p.user.role,
      regulator: p.regulator,
      specialty: p.specialty,
      facilityId: p.facilityId,
      facilityName: p.facility.name,
      departmentId: p.departmentId,
      departmentName: p.department?.name ?? null,
    })),
  });
});

