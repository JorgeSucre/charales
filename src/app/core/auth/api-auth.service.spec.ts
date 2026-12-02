import { TestBed } from '@angular/core/testing';
import { CharalesApi } from '../api/charales-api.service';
import { AppNotice } from '../services/app-notice.service';
import { ApiAuthService, LOGOUT_UNCONFIRMED } from './api-auth.service';
import { AuthUser, SessionStore } from './session.store';

/** Answers that arrive after the session changed (docs/auditoria-robustez: ROB-007, ROB-009). */
describe('ApiAuthService: late answers', () => {
  const user = { email: 'admin@example.com', roles: [], permissions: [] } as unknown as AuthUser;
  let answer: (u: AuthUser | null) => void;
  let logout: () => Promise<void>;
  let auth: ApiAuthService;

  beforeEach(() => {
    sessionStorage.clear();
    logout = () => Promise.resolve();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: CharalesApi,
          useValue: {
            session: () => new Promise<AuthUser | null>((r) => (answer = r)),
            login: () => Promise.resolve(user),
            logout: () => logout(),
          },
        },
      ],
    });
    auth = TestBed.inject(ApiAuthService);
  });

  it('ROB-007: a session check in flight does not bring the user back after «Salir»', async () => {
    TestBed.inject(SessionStore).set({ user, token: '' });
    const check = auth.checkSession();
    auth.logout();
    answer(user);
    expect(await check).toBe(false);
    expect(auth.isLoggedIn()).toBe(false);
    expect(sessionStorage.length).toBe(0);
  });

  it('ROB-007: nor does an old «no session» answer close a login made meanwhile', async () => {
    const check = auth.checkSession();
    await auth.login('admin@example.com', 'x');
    answer(null);
    expect(await check).toBe(true);
    expect(auth.isLoggedIn()).toBe(true);
  });

  it('a check with nothing in between still restores and closes the session', async () => {
    let check = auth.checkSession();
    answer(user);
    expect(await check).toBe(true);
    check = auth.checkSession();
    answer(null);
    expect(await check).toBe(false);
    expect(auth.isLoggedIn()).toBe(false);
  });

  it('ROB-009: says so when the server could not confirm the logout; a new login clears it', async () => {
    const notice = TestBed.inject(AppNotice);
    auth.logout();
    await Promise.resolve();
    expect(notice.message()).toBeNull();
    logout = () => Promise.reject(new Error('sin red'));
    auth.logout();
    await new Promise((r) => setTimeout(r));
    expect(auth.isLoggedIn()).toBe(false);
    expect(notice.message()).toBe(LOGOUT_UNCONFIRMED);
    await auth.login('admin@example.com', 'x');
    expect(notice.message()).toBeNull();
  });
});
