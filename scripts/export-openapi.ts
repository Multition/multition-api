import { writeFile } from 'node:fs/promises';

import { createApp } from '../src/app.js';
import { createOpenApi } from '../src/openapi.js';

const app = await createApp();
try {
  const spec = createOpenApi(app);
  await writeFile(new URL('../openapi/openapi.json', import.meta.url), JSON.stringify(spec, null, 2) + '\n');
} finally {
  await app.close();
}
