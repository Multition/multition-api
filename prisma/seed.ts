/**
 * CLI seed dữ liệu demo. Chạy: `npm run db:seed`, hoặc `npm run db:reset` để dựng lại DB dev.
 * Bảng ID và kịch bản: prisma/SEED.md.
 */
import { PrismaPg } from '@prisma/adapter-pg';

import { env } from '../src/config/env.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { seedDemoData } from './demo-seed.js';

if (env.NODE_ENV === 'production' && process.env.SEED_DEMO !== 'true') {
  console.error('Refusing to seed demo data in production. Set SEED_DEMO=true to confirm.');
  process.exit(1);
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL }) });

try {
  const counts = await seedDemoData(prisma);
  console.log('Seeded demo data:', counts);
} finally {
  await prisma.$disconnect();
}
