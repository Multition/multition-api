import { access, copyFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(repositoryRoot, 'openapi/generated/core-api.d.ts');
const mobileRoot = resolve(repositoryRoot, '../multition-mobile');

// The mobile repo keeps a snapshot so it can be cloned independently.
async function syncMobileContract() {
  try {
    await access(resolve(mobileRoot, 'package.json'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    process.stdout.write('Skipped multition-mobile: clone it beside multition-api to sync.\n');
    return;
  }
  const destination = resolve(mobileRoot, 'src/types/generated/core-api.d.ts');
  await mkdir(dirname(destination), { recursive: true });
  await copyFile(source, destination);
  process.stdout.write('Synced core API types to multition-mobile.\n');
}

await syncMobileContract();
