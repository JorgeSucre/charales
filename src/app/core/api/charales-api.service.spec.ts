import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AppNotice } from '../services/app-notice.service';
import { CharalesApi, MAIL_PENDING_NOTICE, OUTCOME_UNKNOWN_MESSAGE } from './charales-api.service';

/** Rows exactly as GET /api/jugadores and /api/categorias return them for db/mariadb/020_dev_seed.sql. */
const JUGADOR_J0001 = {
  id: 1,
  identificador: 'J-0001',
  nombre: 'Diego',
  apellido_paterno: 'Hernández',
  apellido_materno: 'López',
  fecha_nacimiento: '2016-03-12',
  sexo: 'M',
  telefono: null,
  email: null,
  direccion: 'Calle Pino 12',
  estatus: 'ACTIVO',
  creado_en: '2026-10-08 11:17:18',
  actualizado_en: '2026-10-08 11:17:18',
};
const CATEGORIA = (id: number, nombre: string, activo: number) => ({
  id,
  temporada_id: 1,
  nombre,
  edad_minima: 8,
  edad_maxima: 10,
  cupo_maximo: null,
  activo,
  creado_en: '2026-10-08 11:17:18',
  actualizado_en: '2026-10-08 11:17:18',
});

describe('CharalesApi (HTTP layer to the REST API)', () => {
  let api: CharalesApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(CharalesApi);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('an operation whose e-mail stayed queued returns its result and tells the user (F5-08)', async () => {
    const notice = TestBed.inject(AppNotice);
    const done = api.rpc('UserService', 'save', [{}]);
    http.expectOne('/api/rpc').flush({ result: { id: 7 }, mailPending: true });
    await expect(done).resolves.toEqual({ id: 7 });
    expect(notice.message()).toBe(MAIL_PENDING_NOTICE);
  });

  it('a normal operation shows no notice', async () => {
    const notice = TestBed.inject(AppNotice);
    const done = api.rpc('UserService', 'save', [{}]);
    http.expectOne('/api/rpc').flush({ result: { id: 8 } });
    await expect(done).resolves.toEqual({ id: 8 });
    expect(notice.message()).toBeNull();
  });

  it('players(): GET /api/jugadores, same-origin, no credentials flag needed', async () => {
    const result = api.players();
    const req = http.expectOne('/api/jugadores');
    expect(req.request.method).toBe('GET');
    expect(req.request.withCredentials).toBe(false);
    req.flush([JUGADOR_J0001]);
    expect((await result).length).toBe(1);
  });

  it('maps a real jugadores row to the Player model', async () => {
    const result = api.players();
    http.expectOne('/api/jugadores').flush([JUGADOR_J0001]);
    expect(await result).toEqual([
      {
        id: 1,
        identifier: 'J-0001',
        firstName: 'Diego',
        lastName1: 'Hernández',
        lastName2: 'López',
        birthDate: '2016-03-12',
        sex: 'M',
        phone: null,
        email: null,
        address: 'Calle Pino 12',
        status: 'ACTIVO',
        createdAt: '2026-10-08T11:17:18',
        updatedAt: '2026-10-08T11:17:18',
      },
    ]);
  });

  it('categories(): GET /api/categorias and activo 1/0 → boolean', async () => {
    const result = api.categories();
    const req = http.expectOne('/api/categorias');
    expect(req.request.method).toBe('GET');
    req.flush([CATEGORIA(1, 'Sub-10', 1), CATEGORIA(2, 'Sub-12', 0)]);
    const [sub10, sub12] = await result;
    expect(sub10).toEqual({
      id: 1,
      seasonId: 1,
      name: 'Sub-10',
      minAge: 8,
      maxAge: 10,
      maxCapacity: null,
      active: true,
      createdAt: '2026-10-08T11:17:18',
      updatedAt: '2026-10-08T11:17:18',
    });
    expect(sub12.active).toBe(false);
  });

  it("401: the API's message as the error; session() reads it as «no session»", async () => {
    const players = api.players();
    http
      .expectOne('/api/jugadores')
      .flush(
        { error: 'Tu sesión no está iniciada o ya expiró. Inicia sesión de nuevo.' },
        { status: 401, statusText: 'Unauthorized' },
      );
    await expect(players).rejects.toThrow(
      'Tu sesión no está iniciada o ya expiró. Inicia sesión de nuevo.',
    );

    const session = api.session();
    http
      .expectOne('/auth/session')
      .flush(
        { error: 'Tu sesión no está iniciada o ya expiró. Inicia sesión de nuevo.' },
        { status: 401, statusText: 'Unauthorized' },
      );
    expect(await session).toBeNull();
  });

  it("403: the API's permission message", async () => {
    const result = api.categories();
    http
      .expectOne('/api/categorias')
      .flush(
        { error: 'No tienes permiso para realizar esta acción.' },
        { status: 403, statusText: 'Forbidden' },
      );
    await expect(result).rejects.toThrow('No tienes permiso para realizar esta acción.');
  });

  it("ROB-002: an operation without the API's answer is «maybe saved», never «try again»", async () => {
    const save = () => api.rpc('NoticeService', 'save', [{}]);
    const cut = save();
    http.expectOne('/api/rpc').error(new ProgressEvent('error'), { status: 0 });
    await expect(cut).rejects.toThrow(OUTCOME_UNKNOWN_MESSAGE);
    // Apache answers 502 AFTER handing the request to the API: it died, or took longer than ProxyTimeout.
    for (const status of [502, 504]) {
      const lost = save();
      http.expectOne('/api/rpc').flush('<h1>Proxy Error</h1>', { status, statusText: 'x' });
      await expect(lost).rejects.toThrow(OUTCOME_UNKNOWN_MESSAGE);
    }
  });

  it("ROB-002: a refusal is told as such — the API's own 503, or a proxy that could not deliver the request", async () => {
    const busy = api.rpc('VenueService', 'save', [{}]);
    http
      .expectOne('/api/rpc')
      .flush(
        { error: 'El sistema está ocupado. Intenta de nuevo.' },
        { status: 503, statusText: 'Service Unavailable' },
      );
    await expect(busy).rejects.toThrow('El sistema está ocupado. Intenta de nuevo.');
    const down = api.rpc('VenueService', 'save', [{}]); // Apache, API not listening: HTML, nothing was sent to it
    http
      .expectOne('/api/rpc')
      .flush('<h1>Service Unavailable</h1>', { status: 503, statusText: 'Service Unavailable' });
    await expect(down).rejects.toThrow('No se pudo conectar con el servidor');
  });

  it('ROB-014: a password change whose answer was lost is «maybe saved» too', async () => {
    const change = api.changePassword('demo1234', 'Nueva2026x');
    http.expectOne('/auth/password').flush('', { status: 502, statusText: 'Bad Gateway' });
    await expect(change).rejects.toThrow(OUTCOME_UNKNOWN_MESSAGE);
    const reset = api.confirmPasswordReset('token', 'Nueva2026x');
    http.expectOne('/auth/password-reset/confirm').error(new ProgressEvent('error'), { status: 0 });
    await expect(reset).rejects.toThrow(OUTCOME_UNKNOWN_MESSAGE);
  });

  it('ROB-013: a request that never answers ends with the same message instead of blocking the form', async () => {
    vi.useFakeTimers();
    try {
      const hung = api.rpc('VenueService', 'save', [{}]);
      const outcome = expect(hung).rejects.toThrow(OUTCOME_UNKNOWN_MESSAGE);
      const request = http.expectOne('/api/rpc');
      await vi.advanceTimersByTimeAsync(89_000); // longer than any proxy in front of the API
      expect(request.cancelled).toBe(false);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(request.cancelled).toBe(true);
      await outcome;
    } finally {
      vi.useRealTimers();
    }
  }, 3_000);

  it('status 0 / proxy 502 (API unreachable): a clear connection message, also from session()', async () => {
    const result = api.session();
    http.expectOne('/auth/session').error(new ProgressEvent('error'), { status: 0 });
    await expect(result).rejects.toThrow('No se pudo conectar con el servidor');

    const viaProxy = api.players(); // ng serve proxy with the API stopped: 502, empty body
    http.expectOne('/api/jugadores').flush('', { status: 502, statusText: 'Bad Gateway' });
    await expect(viaProxy).rejects.toThrow('No se pudo conectar con el servidor');
  });

  it('login(): POST /auth/login with a JSON body; the cookie is left to the browser', async () => {
    const result = api.login('admin@example.com', 'demo1234');
    const req = http.expectOne('/auth/login');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ email: 'admin@example.com', password: 'demo1234' });
    req.flush({ email: 'admin@example.com', roles: ['ADMINISTRADOR'] });
    expect((await result).roles).toEqual(['ADMINISTRADOR']);
  });

  it('logout(): POST /auth/logout', async () => {
    const result = api.logout();
    const req = http.expectOne('/auth/logout');
    expect(req.request.method).toBe('POST');
    req.flush(null, { status: 204, statusText: 'No Content' });
    await result;
  });
});
