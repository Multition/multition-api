import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';

import { env } from './config/env.js';
import { PrismaClient } from './generated/prisma/client.js';

@Injectable()
export class DatabaseService extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({
      adapter: new PrismaPg({
        connectionString: env.DATABASE_URL,
        connectionTimeoutMillis: 3000,
        query_timeout: 3000,
      }),
    });
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
