import { isUtf8 } from 'node:buffer';

import { FileTypeValidator } from '@nestjs/common';
import type {} from 'multer';

import { ApiProblem } from '../http/api-problem.js';

export const maxCvSizeBytes = 5_000_000;
const pdfType = new FileTypeValidator({ fileType: /^application\/pdf$/ });

export async function validateCvFile(file: Express.Multer.File | undefined) {
  if (!file || file.buffer.length === 0) {
    throw new ApiProblem({
      status: 422,
      code: 'VALIDATION_FAILED',
      title: 'CV file required',
      detail: 'Supply one non-empty PDF file.',
      errors: [{ field: 'file', message: 'Supply one non-empty PDF file.' }],
    });
  }
  if (file.buffer.length > maxCvSizeBytes) {
    throw new ApiProblem({
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
      title: 'CV file too large',
      detail: 'Select a PDF no larger than 5,000,000 bytes.',
    });
  }
  if (file.mimetype !== 'application/pdf' || !(await pdfType.isValid(file))) {
    throw new ApiProblem({
      status: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      title: 'PDF required',
      detail: 'Supply application/pdf content that can be identified as a PDF.',
    });
  }
  // Busboy decodes filename parameters as latin1; recover UTF-8 without damaging latin1 names.
  const rawName = Buffer.from(file.originalname, 'latin1');
  const isLatin1 = [...file.originalname].every((character) => character.charCodeAt(0) <= 255);
  const fileName = isLatin1 && isUtf8(rawName) ? rawName.toString('utf8') : file.originalname;
  if (fileName.includes('\0') || [...fileName].length > 255) {
    throw new ApiProblem({
      status: 422,
      code: 'VALIDATION_FAILED',
      title: 'Invalid file name',
      detail: 'The file name cannot contain null characters or exceed 255 characters.',
      errors: [
        {
          field: 'file',
          message: 'Select a file name of at most 255 characters without null characters.',
        },
      ],
    });
  }
  return { fileName, bytes: file.buffer };
}
