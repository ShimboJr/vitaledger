import { LabOrderStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';

export const K_ANONYMITY_THRESHOLD = 5;

function applyKSuppression<T extends { count: number }>(
  buckets: T[],
  k = K_ANONYMITY_THRESHOLD,
): { items: T[]; suppressedGroups: number; kThreshold: number } {
  const items: T[] = [];
  let suppressedGroups = 0;
  for (const b of buckets) {
    if (b.count < k) {
      suppressedGroups += 1;
    } else {
      items.push(b);
    }
  }
  return { items, suppressedGroups, kThreshold: k };
}

/**
 * Facility and platform analytics sourced strictly from anonymised AnalyticsEvent rows
 * (plus operational LabOrder timestamps & DrugStock inventory). Groups with k < 5 are suppressed.
 */
export async function getAnalyticsReport(params: {
  facilityId?: string | null;
  fromDate?: Date;
  toDate?: Date;
}) {
  const where = {
    ...(params.facilityId ? { facilityId: params.facilityId } : {}),
    ...(params.fromDate || params.toDate
      ? {
          occurredAt: {
            ...(params.fromDate ? { gte: params.fromDate } : {}),
            ...(params.toDate ? { lte: params.toDate } : {}),
          },
        }
      : {}),
  };

  const events = await prisma.analyticsEvent.findMany({
    where,
    select: {
      occurredAt: true,
      diagnosisCode: true,
      ageBand: true,
      sex: true,
      eventType: true,
    },
  });

  // 1. Visits per day
  const visitsMap = new Map<string, number>();
  // 2. Top diagnoses
  const diagMap = new Map<string, number>();
  // 3. Age / Sex bands
  const demoMap = new Map<string, { ageBand: string; sex: string; count: number }>();

  for (const ev of events) {
    const day = ev.occurredAt.toISOString().slice(0, 10);
    visitsMap.set(day, (visitsMap.get(day) ?? 0) + 1);

    if (ev.diagnosisCode) {
      diagMap.set(ev.diagnosisCode, (diagMap.get(ev.diagnosisCode) ?? 0) + 1);
    }

    const ageBand = ev.ageBand;
    const sex = ev.sex;
    const key = `${ageBand}:${sex}`;
    const existing = demoMap.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      demoMap.set(key, { ageBand, sex, count: 1 });
    }
  }

  const visitsByDay = applyKSuppression(
    Array.from(visitsMap.entries())
      .map(([date, count]) => ({ date, count }))
      .sort((a, b) => a.date.localeCompare(b.date)),
  );

  const topDiagnoses = applyKSuppression(
    Array.from(diagMap.entries())
      .map(([diagnosisCode, count]) => ({ diagnosisCode, count }))
      .sort((a, b) => b.count - a.count),
  );

  const ageSexBands = applyKSuppression(
    Array.from(demoMap.values()).sort((a, b) => b.count - a.count),
  );

  // 4. Operational lab turnaround time (minutes, aggregated only when >= k completed orders)
  const completedLabs = await prisma.labOrder.findMany({
    where: {
      ...(params.facilityId ? { facilityId: params.facilityId } : {}),
      status: LabOrderStatus.COMPLETED,
      completedAt: { not: null },
    },
    select: { orderedAt: true, completedAt: true },
    take: 500,
  });

  let labTurnaround: {
    sampleSize: number | null;
    averageMinutes: number | null;
    suppressed: boolean;
  };
  if (completedLabs.length < K_ANONYMITY_THRESHOLD) {
    labTurnaround = { sampleSize: null, averageMinutes: null, suppressed: true };
  } else {
    const totalMin = completedLabs.reduce((sum, l) => {
      const diffMs = (l.completedAt?.getTime() ?? l.orderedAt.getTime()) - l.orderedAt.getTime();
      return sum + Math.max(0, diffMs / 60_000);
    }, 0);
    labTurnaround = {
      sampleSize: completedLabs.length,
      averageMinutes: Math.round((totalMin / completedLabs.length) * 10) / 10,
      suppressed: false,
    };
  }

  // 5. Stock summary (operational inventory only, non-patient data)
  const stockRows = await prisma.drugStock.findMany({
    where: params.facilityId ? { facilityId: params.facilityId } : undefined,
    select: { quantity: true, reorderLevel: true, expiryDate: true },
  });
  const now = new Date();
  const stockSummary = {
    totalBatches: stockRows.length,
    lowStockBatches: stockRows.filter((s) => s.quantity <= s.reorderLevel).length,
    expiredBatches: stockRows.filter((s) => s.expiryDate <= now).length,
  };

  return {
    kThreshold: K_ANONYMITY_THRESHOLD,
    totalEventsEvaluated: events.length,
    visitsByDay,
    topDiagnoses,
    ageSexBands,
    labTurnaround,
    stockSummary,
  };
}

