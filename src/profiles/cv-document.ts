import type { components } from '../../openapi/generated/mvp-v1.js';
import type { CvDocument } from '../generated/prisma/client.js';
import { ApiProblem } from '../http/api-problem.js';

export const cvDownloadLifetimeSeconds = 120;
export const cvObjectPrefix = 'cv/';
const managedKey =
  /^cv\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.pdf$/;

export function isManagedCvObject(key: string) {
  return managedKey.test(key);
}

export function toCvMetadata(cv: CvDocument): components['schemas']['CvMetadata'] {
  return {
    id: cv.id,
    fileName: cv.fileName,
    sizeBytes: cv.sizeBytes,
    uploadedAt: cv.uploadedAt.toISOString(),
  };
}

export function cvNotCurrent() {
  return new ApiProblem({
    status: 409,
    code: 'CV_NOT_CURRENT',
    title: 'CV is not current',
    detail: 'Select the caller’s current CV before sharing or replaying the upload.',
  });
}

export function cvUnavailable() {
  return new ApiProblem({
    status: 404,
    code: 'NOT_FOUND',
    title: 'CV unavailable',
    detail: 'The requested CV is unavailable to the caller.',
  });
}
