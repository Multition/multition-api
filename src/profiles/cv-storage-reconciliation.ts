import type { DatabaseService } from '../database.service.js';
import type { R2StorageService } from '../storage/r2-storage.service.js';
import { cvObjectPrefix, isManagedCvObject } from './cv-document.js';

async function classifyObject(database: Pick<DatabaseService, 'cvDocument'>, key: string) {
  if (!isManagedCvObject(key)) {
    return 'unmanaged';
  }
  const cv = await database.cvDocument.findUnique({
    where: { objectKey: key },
    select: { retiredAt: true },
  });
  if (!cv) {
    return 'orphaned';
  }
  return cv.retiredAt === null ? 'active' : 'retired';
}

/** Orphan removal requires all CV writers to be stopped and in-flight requests drained. */
export async function reconcileCvStorage(
  database: Pick<DatabaseService, 'cvDocument'>,
  storage: Pick<R2StorageService, 'listObjects' | 'deleteObject'>,
  options: { apply: boolean; writesPaused: boolean },
) {
  if (options.apply && !options.writesPaused) {
    throw new Error('Pause all CV writers and drain in-flight requests before applying cleanup');
  }
  const counts = {
    examined: 0,
    active: 0,
    orphaned: 0,
    retired: 0,
    unmanaged: 0,
    deleted: 0,
    failed: 0,
  };
  let nextToken: string | undefined;
  do {
    const page = await storage.listObjects(cvObjectPrefix, nextToken);
    nextToken = page.nextToken;
    for (const key of page.keys) {
      counts.examined += 1;
      const state = await classifyObject(database, key);
      counts[state] += 1;
      if (state === 'active' || state === 'unmanaged' || !options.apply) {
        continue;
      }
      try {
        await storage.deleteObject(key);
        counts.deleted += 1;
      } catch {
        counts.failed += 1;
      }
    }
  } while (nextToken);
  return counts;
}
