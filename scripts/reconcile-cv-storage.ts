import 'reflect-metadata';

import { DatabaseService } from '../src/database.service.js';
import { reconcileCvStorage } from '../src/profiles/cv-storage-reconciliation.js';
import { R2StorageService } from '../src/storage/r2-storage.service.js';

const args = process.argv.slice(2);
const allowedArgs = new Set(['--apply', '--writes-paused']);
if (args.some((arg) => !allowedArgs.has(arg))) {
  throw new Error(
    'Usage: node --import tsx scripts/reconcile-cv-storage.ts [--apply --writes-paused]',
  );
}
const options = { apply: args.includes('--apply'), writesPaused: args.includes('--writes-paused') };
if (options.apply && !options.writesPaused) {
  throw new Error('Stop all CV writers and drain requests, then explicitly pass --writes-paused');
}
const database = new DatabaseService();
const storage = new R2StorageService();
try {
  const counts = await reconcileCvStorage(database, storage, options);
  // Never print object keys, original file names, credentials or signed URLs.
  console.log(JSON.stringify({ mode: options.apply ? 'apply' : 'dry-run', ...counts }));
  if (counts.failed > 0) {
    process.exitCode = 1;
  }
} catch {
  console.error('Private CV storage reconciliation failed; no unverified objects will be deleted.');
  process.exitCode = 1;
} finally {
  storage.onModuleDestroy();
  await database.$disconnect();
}
