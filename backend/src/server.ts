import { readdir, readFile } from 'node:fs/promises';
import { createPool } from './db.ts';
import { createApp } from './app.ts';

const { DATABASE_URL, JWT_SECRET, ADMIN_PHONE, NODE_ENV, PORT = '3000' } = process.env;
if (!DATABASE_URL || !JWT_SECRET || JWT_SECRET.length < 32) {
  console.error('Set DATABASE_URL and JWT_SECRET (at least 32 characters). See .env.example.');
  process.exit(1);
}
const pool = createPool(DATABASE_URL);
const dir = new URL('../../database/migrations/', import.meta.url);
await pool.withClient(async c => {
  await c.script('CREATE TABLE IF NOT EXISTS schema_migrations(name text PRIMARY KEY)');
  for (const name of (await readdir(dir)).sort()) {
    if ((await c.query('SELECT 1 FROM schema_migrations WHERE name=$1', [name])).length) continue;
    await c.script(await readFile(new URL(name, dir), 'utf8'));
    await c.query('INSERT INTO schema_migrations VALUES ($1)', [name]);
    console.log('applied', name);
  }
});
createApp({ pool, secret: JWT_SECRET, production: NODE_ENV === 'production', adminPhone: ADMIN_PHONE })
  .listen(Number(PORT), process.env.HOST ?? '127.0.0.1', () => console.log(`OneTap running on http://localhost:${PORT}`));
