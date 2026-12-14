import 'dotenv/config';
import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  SUPABASE_URL: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.url({ protocol: /^https$/ })
      .transform((value) => new URL(value))
      .refine((url) => url.href === `${url.origin}/`, 'Use the HTTPS project origin')
      .transform((url) => url.origin)
      .optional(),
  ),
  ADMIN_USER_IDS: z.string().default('').transform((value) =>
    value.split(',').map((id) => id.trim()).filter(Boolean),
  ).pipe(z.array(z.uuid())),
  DATABASE_URL: z
    .url()
    .default(() => {
      if (process.env.NODE_ENV === 'production') {
        throw new Error('DATABASE_URL is required in production');
      }
      return 'postgresql://multition:multition@localhost:5432/multition';
    }),
});

export const env = EnvSchema.parse(process.env);
