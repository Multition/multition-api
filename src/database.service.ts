import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';

import { env } from './config/env.js';
import { PrismaClient } from './generated/prisma/client.js';

@Injectable()
export class DatabaseService extends PrismaClient implements OnModuleDestroy {
  constructor() {
    // The Prisma PostgreSQL adapter reads timestamps as UTC, including raw cursor positions.
    const databaseUrl = new URL(env.DATABASE_URL);
    const options = databaseUrl.searchParams.get('options') || process.env.PGOPTIONS;
    databaseUrl.searchParams.set('options', [options, '-c timezone=UTC'].filter(Boolean).join(' '));

    super({
      adapter: new PrismaPg({
        connectionString: databaseUrl.href,
        connectionTimeoutMillis: 3000,
        query_timeout: 3000,
      }),
    });
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
