/**
 * The fictitious test seed, server side: its own bundle (`npm run api:build` → api/.build/seed.mjs), apart from the
 * domain bridge (domain.mjs), so a production server does not carry it. Only `npm run db:setup -- --demo` (api/demo.ts,
 * refused with NODE_ENV=production) and the API tests load it, through rpc.ts testSeed(). The official package leaves it
 * out.
 */
import '@angular/compiler';
import { MockDb } from '../../src/app/core/data/mock-db';
import { seedTables as seedData } from '../../src/app/core/data/mock-db.seed';

export type Tables = Record<string, Record<string, unknown>[]>;

/** The seed over MockDb's own catalog (roles, permissions): tables keyed like MockDb. */
export function seedTables(): Tables {
  const db = Object.assign(new MockDb(), seedData()) as unknown as Tables;
  return Object.fromEntries(Object.entries(db).filter(([, v]) => Array.isArray(v))) as Tables;
}
