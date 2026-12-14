import { Controller, Get, Header, Inject, ServiceUnavailableException } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';

import { DatabaseService } from './database.service.js';
import { logger } from './lib/logger.js';

const revision = process.env.APP_REVISION ?? 'development';

class Health {
  @ApiProperty({ type: String, enum: ['ok'] })
  status!: 'ok';

  @ApiProperty({ type: String, example: 'multition-api' })
  service!: string;

  @ApiProperty({ type: String, example: '0.1.0' })
  version!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  timestamp!: string;
}

@ApiTags('System')
@Controller()
export class HealthController {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  @Get('health')
  @Header('Cache-Control', 'no-store')
  @Header('X-Multition-Revision', revision)
  @ApiOperation({ operationId: 'getHealth', summary: 'Check Core API health' })
  @ApiOkResponse({ type: Health, description: 'Service is available.' })
  health(): Health {
    return {
      status: 'ok',
      service: 'multition-api',
      version: '0.1.0',
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ready')
  @Header('Cache-Control', 'no-store')
  @Header('X-Multition-Revision', revision)
  @ApiOperation({ operationId: 'getReadiness', summary: 'Check database readiness' })
  @ApiOkResponse({ type: Health, description: 'Database is reachable.' })
  @ApiServiceUnavailableResponse({ description: 'Database is unavailable.' })
  async ready(): Promise<Health> {
    try {
      await this.database.$queryRaw`SELECT 1`;
    } catch {
      logger.warn('Database readiness check failed');
      throw new ServiceUnavailableException('Database is unavailable');
    }
    return this.health();
  }
}
