import path from 'node:path';
import dotenv from 'dotenv';
import { prisma } from '../src/config/prisma.js';
import { chainService } from '../src/services/chain.service.js';
import { seedClinicalLookups } from './seeds/clinical-lookups.js';
import { seedDemoDataset } from './seeds/demo-data.js';

dotenv.config({ path: path.resolve(import.meta.dirname, '../.env') });
dotenv.config();

async function main(): Promise<void> {
  const defaultSettings = [
    {
      key: 'FEATURE_EXTERNAL_WALLETS',
      value: process.env.FEATURE_EXTERNAL_WALLETS === 'true',
      description: 'Feature flag controlling external wallet linking UI visibility',
    },
    {
      key: 'MAX_WALLETS_PER_IDENTITY',
      value: Number(process.env.MAX_WALLETS_PER_IDENTITY ?? 5),
      description: 'Maximum active wallets allowed per on-chain identity',
    },
    {
      key: 'K_ANONYMITY_THRESHOLD',
      value: 5,
      description: 'Minimum cohort size for anonymised analytics suppression',
    },
  ];

  for (const setting of defaultSettings) {
    await prisma.setting.upsert({
      where: { key: setting.key },
      update: { value: setting.value, description: setting.description },
      create: setting,
    });
  }

  const lookupCounts = await seedClinicalLookups(prisma);
  console.log('Seeded VitaLedger settings and clinical lookups:', lookupCounts);

  const demoSummary = await seedDemoDataset(prisma);
  console.log('Seeded VitaLedger synthetic demo dataset:', demoSummary);
}

main()
  .catch((err: unknown) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    chainService.resetOverrides();
    chainService.getProvider().destroy();
    await prisma.$disconnect();
    process.exit(0);
  });
