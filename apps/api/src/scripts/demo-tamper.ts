import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AnchorStatus, Role, TamperAlertStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { verifyClinicalRecordIntegrity } from '../services/record.service.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKUP_FILE = path.resolve(__dirname, '../../.demo-tamper-backup.json');

interface TamperBackup {
  recordId: string;
  chainRecordId: string;
  patientId: string;
  originalCiphertext: string;
  originalIv: string;
  originalAuthTag: string;
  originalContentHash: string;
  tamperedAt: string;
}

async function runTamper(): Promise<void> {
  if (fs.existsSync(BACKUP_FILE)) {
    const existing = JSON.parse(fs.readFileSync(BACKUP_FILE, 'utf8')) as TamperBackup;
    console.log(
      `A demo tamper backup already exists for record ${existing.recordId}. Run "pnpm demo:tamper:undo" first to restore it.`,
    );
    return;
  }

  // Prefer an anchored clinical record belonging to primary demo patient01
  const demoUser = await prisma.user.findUnique({
    where: { email: 'patient01@demo.vitaledger.org' },
    include: { patient: true },
  });

  const targetRecord =
    (demoUser?.patient
      ? await prisma.clinicalRecord.findFirst({
          where: {
            patientId: demoUser.patient.id,
            anchorStatus: AnchorStatus.ANCHORED,
          },
          orderBy: { createdAt: 'desc' },
        })
      : null) ??
    (await prisma.clinicalRecord.findFirst({
      where: { anchorStatus: AnchorStatus.ANCHORED },
      orderBy: { createdAt: 'desc' },
    })) ??
    (await prisma.clinicalRecord.findFirst({
      orderBy: { createdAt: 'desc' },
    }));

  if (!targetRecord) {
    throw new Error('No clinical records found in database. Run "pnpm db:seed" first.');
  }

  const backup: TamperBackup = {
    recordId: targetRecord.id,
    chainRecordId: targetRecord.chainRecordId,
    patientId: targetRecord.patientId,
    originalCiphertext: targetRecord.ciphertext,
    originalIv: targetRecord.iv,
    originalAuthTag: targetRecord.authTag,
    originalContentHash: targetRecord.contentHash,
    tamperedAt: new Date().toISOString(),
  };

  fs.writeFileSync(BACKUP_FILE, JSON.stringify(backup, null, 2), 'utf8');

  // Flip bytes directly inside the stored Base64 ciphertext in Postgres, bypassing RecordService
  const raw = Buffer.from(targetRecord.ciphertext, 'base64');
  if (raw.length > 0) {
    raw[0] = (raw[0] ?? 0) ^ 0xff;
  }
  const corruptedCiphertext = raw.toString('base64');

  await prisma.clinicalRecord.update({
    where: { id: targetRecord.id },
    data: { ciphertext: corruptedCiphertext },
  });

  // Run integrity verification so the mismatch raises a CRITICAL TamperAlert and notifies auditors
  const check = await verifyClinicalRecordIntegrity(targetRecord.id, 'DEMO_TAMPER_SCRIPT');

  // Notify active auditors so the Auditor dashboard immediately reflects the tamper alert
  const auditors = await prisma.user.findMany({
    where: { role: Role.AUDITOR, status: 'ACTIVE' },
    select: { id: true },
  });
  if (auditors.length > 0) {
    await prisma.notification.createMany({
      data: auditors.map((a) => ({
        userId: a.id,
        type: 'TAMPER_ALERT',
        title: 'CRITICAL: Clinical Record Tampering Detected',
        message: `Direct database mutation detected on record ${targetRecord.id} (${targetRecord.recordType}). Recomputed integrity check failed.`,
        metadata: { recordId: targetRecord.id, chainRecordId: targetRecord.chainRecordId },
      })),
    });
  }

  console.log('\n============================================================');
  console.log('DEMO TAMPER EXECUTED (Direct DB Bypass)');
  console.log('============================================================');
  console.log(`Record ID:        ${targetRecord.id}`);
  console.log(`Record Type:      ${targetRecord.recordType}`);
  console.log(`Chain Record ID:  ${targetRecord.chainRecordId}`);
  console.log(`Anchored Hash:    ${targetRecord.contentHash}`);
  console.log(`Integrity Status: ${check.status}`);
  console.log(`Backup Snapshot:  ${BACKUP_FILE}`);
  console.log('\nNext steps in UI:');
  console.log('  1. View this record as Patient (patient01) or Doctor -> Red TAMPERED integrity badge.');
  console.log('  2. Open Auditor Portal -> Integrity & Tamper Alerts -> CRITICAL alert raised.');
  console.log('  3. Run "pnpm demo:tamper:undo" to restore the original record.\n');
}

async function runUndo(): Promise<void> {
  if (!fs.existsSync(BACKUP_FILE)) {
    console.log('No active tamper backup found (.demo-tamper-backup.json). Nothing to restore.');
    return;
  }

  const backup = JSON.parse(fs.readFileSync(BACKUP_FILE, 'utf8')) as TamperBackup;

  await prisma.clinicalRecord.update({
    where: { id: backup.recordId },
    data: {
      ciphertext: backup.originalCiphertext,
      iv: backup.originalIv,
      authTag: backup.originalAuthTag,
      contentHash: backup.originalContentHash,
    },
  });

  await prisma.tamperAlert.updateMany({
    where: { recordId: backup.recordId, status: TamperAlertStatus.OPEN },
    data: {
      status: TamperAlertStatus.RESOLVED,
      resolvedAt: new Date(),
    },
  });

  fs.unlinkSync(BACKUP_FILE);

  const check = await verifyClinicalRecordIntegrity(backup.recordId, 'DEMO_TAMPER_UNDO');
  console.log('\n============================================================');
  console.log('DEMO TAMPER RESTORED');
  console.log('============================================================');
  console.log(`Record ID:        ${backup.recordId}`);
  console.log(`Integrity Status: ${check.status}`);
  console.log('Open tamper alerts marked RESOLVED and backup snapshot deleted.\n');
}

const mode = process.argv[2] === 'undo' ? 'undo' : 'tamper';

(mode === 'undo' ? runUndo() : runTamper())
  .catch((err: unknown) => {
    console.error('Demo tamper script failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

