/**
 * Global setup of the frontend tests (angular.json test → setupFiles). The tests run on MockDb with the fictitious
 * seed (core/data/mock-db.seed.ts); the application's MockDb starts empty, so the bundle never carries that data.
 */
import { TestBed } from '@angular/core/testing';
import { SEEDED_MOCK_DB } from './app/core/data/mock-db.seed';

beforeEach(() => {
  TestBed.configureTestingModule({ providers: [SEEDED_MOCK_DB] });
});
