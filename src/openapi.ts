import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

export function createOpenApi(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('Multition Core API')
    .setDescription('API contract for the Multition application.')
    .setVersion('0.1.0')
    .setOpenAPIVersion('3.1.0')
    .addServer('/')
    .addTag('System', 'Service health and database readiness.')
    .addTag('Profiles', 'Current account and onboarding state.')
    .addTag('Teams', 'Current teams, rosters and recruitment management.')
    .addTag('Messaging', 'Direct chat requests, team chats and text messages.')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'SupabaseBearer')
    .build();
  const document = SwaggerModule.createDocument(app, config);
  const license = { name: 'Private course project', identifier: 'LicenseRef-Proprietary' };
  document.info.license = license;
  document.security = [];
  return document;
}
