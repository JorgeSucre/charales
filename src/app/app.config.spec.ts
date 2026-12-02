import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { appConfig } from './app.config';
import { RPC_METHODS } from './core/api/rpc-methods';
import { RPC_SERVICES } from './core/api/rpc-services';
import { ApiAuthService } from './core/auth/api-auth.service';
import { AuthService } from './core/auth/auth.service';
import { MockDb } from './core/data/mock-db';
import { PlayerService } from './core/services/player.service';

/**
 * The providers the app really starts with (main.ts → appConfig). The other specs build their own providers, so they
 * would not notice if appConfig went back to the in-memory MockDb (regression of 234a979): this one does.
 */
describe('appConfig: the app runs on the real API (D13)', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [...appConfig.providers, provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('AuthService is the API session (cookie), not the in-memory one', () => {
    expect(TestBed.inject(AuthService)).toBe(TestBed.inject(ApiAuthService));
  });

  it('every domain service is an API client with exactly its allowlisted methods', () => {
    for (const [name, token] of Object.entries(RPC_SERVICES)) {
      const service = TestBed.inject(token) as Record<string, unknown>;
      expect(service, name).not.toBeInstanceOf(token);
      expect(Object.keys(service).sort(), name).toEqual(
        [...RPC_METHODS[name as keyof typeof RPC_METHODS]].sort(),
      );
    }
  });

  it('a domain call goes to POST /api/rpc and never touches MockDb', async () => {
    const db = TestBed.inject(MockDb);
    const players = db.players.length;
    const pending = TestBed.inject(PlayerService).search({ query: 'Ana' });
    const req = http.expectOne('/api/rpc');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({
      service: 'PlayerService',
      method: 'search',
      args: [{ query: 'Ana' }],
    });
    const page = { items: [], total: 0 };
    req.flush({ result: page });
    expect(await pending).toEqual(page);
    expect(db.players.length).toBe(players);
  });
});
