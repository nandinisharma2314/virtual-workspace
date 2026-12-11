import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

/** Same UTC session as the API (see src/database/pg-options.ts). */
function withUtcSession(url: string) {
  if (!url || /[?&]options=/.test(url)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}options=${encodeURIComponent('-c TimeZone=UTC')}`;
}

export default defineConfig({
  schema: './src/database/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: withUtcSession(process.env.DATABASE_URL!),
  },
});