import { TestBed } from '@angular/core/testing';
import { MockDb } from './mock-db';
import { SeededMockDb, seedTables } from './mock-db.seed';

/**
 * The application's MockDb carries no fictitious data (it is in every bundle, as the domain services' dependency):
 * only the system catalog. The tests get the seed through SEEDED_MOCK_DB (src/test-setup.ts).
 */
describe('MockDb seed lives outside the application', () => {
  it('a plain MockDb has the role and permission catalog and nothing else', () => {
    const db = new MockDb();
    expect(db.roles.map((r) => r.name)).toEqual([
      'ADMINISTRADOR',
      'SECRETARIA',
      'ENTRENADOR',
      'TUTOR',
    ]);
    expect(db.permissions.length).toBeGreaterThan(0);
    for (const table of Object.keys(seedTables()) as (keyof MockDb)[])
      expect(db[table], String(table)).toEqual([]);
    expect(JSON.stringify(db)).not.toMatch(/example\.com|demo/);
  });

  it('the tests run on the seed: TestBed gives a SeededMockDb with its data', () => {
    const db = TestBed.inject(MockDb);
    expect(db).toBeInstanceOf(SeededMockDb);
    expect(db.users.some((u) => u.email === 'admin@example.com')).toBe(true);
    expect(db.players.length).toBeGreaterThan(0);
  });
});
