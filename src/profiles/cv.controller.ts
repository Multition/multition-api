import {
  Controller,
  Delete,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';

import { ProfileRequiredGuard } from '../auth/profile-required.guard.js';
import { SupabaseAuthGuard, type AuthenticatedRequest } from '../auth/supabase-auth.guard.js';
import { ApiProblem } from '../http/api-problem.js';
import { ApiIdempotencyKey, ApiProblems, ApiUuidPath } from '../messaging/swagger.js';
import { maxCvSizeBytes, validateCvFile } from './cv-file.js';
import { cvDownloadLinkSchema, cvMetadataSchema } from './cv.schema.js';
import { CvService } from './cv.service.js';

@ApiTags('CV')
@ApiBearerAuth('SupabaseBearer')
@UseGuards(SupabaseAuthGuard, ProfileRequiredGuard)
@Controller('v1/me/cv')
export class CvController {
  constructor(@Inject(CvService) private readonly cv: CvService) {}

  @Put()
  @ApiOperation({ operationId: 'putMyCv', summary: 'Upload or replace the current private PDF CV' })
  @ApiIdempotencyKey()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'Non-empty PDF up to 5,000,000 bytes.',
        },
      },
    },
  })
  @ApiCreatedResponse({ description: 'First active CV saved.', schema: cvMetadataSchema })
  @ApiOkResponse({
    description: 'CV replaced or current upload replayed.',
    schema: cvMetadataSchema,
  })
  @ApiProblems(400, 403, 409, 413, 415, 422)
  @UseInterceptors(
    FileInterceptor('file', {
      // Busboy signals the limit when it is reached; allow the exact contract boundary.
      limits: { files: 1, fields: 0, fileSize: maxCvSizeBytes + 1 },
    }),
  )
  async upload(
    @Req() request: AuthenticatedRequest,
    @Headers('Idempotency-Key') key: unknown,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (!request.is('multipart/form-data')) {
      throw new ApiProblem({
        status: 415,
        code: 'UNSUPPORTED_MEDIA_TYPE',
        title: 'Multipart upload required',
        detail: 'Send one PDF file as multipart/form-data.',
      });
    }
    const result = await this.cv.upload(request.auth.userId, key, await validateCvFile(file));
    response.status(result.status);
    return result.body;
  }

  @Delete(':cvId')
  @HttpCode(204)
  @ApiOperation({
    operationId: 'deleteMyCv',
    summary: 'Remove this CV version and revoke its shares',
  })
  @ApiUuidPath('cvId')
  @ApiNoContentResponse({ description: 'There is no current CV with this ID for the caller.' })
  @ApiProblems(400, 403)
  remove(@Req() request: AuthenticatedRequest, @Param('cvId', ParseUUIDPipe) id: string) {
    return this.cv.remove(request.auth.userId, id.toLowerCase());
  }

  @Post('download-link')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'createMyCvDownloadLink',
    summary: 'Get a short-lived link to the caller’s current CV',
  })
  @ApiOkResponse({
    description: 'Signed GET URL valid for at most 120 seconds.',
    schema: cvDownloadLinkSchema,
  })
  @ApiProblems(403, 404)
  createDownloadLink(@Req() request: AuthenticatedRequest) {
    return this.cv.createDownloadLink(request.auth.userId);
  }
}
