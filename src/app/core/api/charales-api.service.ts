import { HttpClient, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, TimeoutError, firstValueFrom, timeout } from 'rxjs';
import { AuthUser, SessionStore } from '../auth/session.store';
import { Category, Player } from '../models';
import { AppNotice } from '../services/app-notice.service';
import { UNEXPECTED_MESSAGE } from '../../shared/validate';
import { API_URL } from '../config/app-environment';

/** Sends the API paths to API_URL, with the cookie (cross-origin, same-site: the API answers CORS for APP_URL). */
export const apiUrlInterceptor: HttpInterceptorFn = (req, next) =>
  next(
    API_URL && req.url.startsWith('/')
      ? req.clone({ url: API_URL + req.url, withCredentials: true })
      : req,
  );

/** The operation happened; its e-mail is queued (F5-08). Said plainly: nobody should repeat the operation. */
export const MAIL_PENDING_NOTICE =
  'Los datos se guardaron, pero el correo de acceso todavía no se pudo enviar. El sistema lo reintentará; si no llega, la persona puede usar «¿Olvidaste tu contraseña?» con ese correo.';

/**
 * HTTP layer to the Charales REST API (docs/API.md). Same-origin through the dev-server proxy (proxy.conf.json), so
 * the browser sends the HttpOnly `charales_sid` cookie by itself: Angular never reads or stores it (with API_URL set,
 * apiUrlInterceptor adds `withCredentials`). Returns Promises and throws `Error` with the API's message, like every other service,
 * so `Submission` and `<app-load-state>` show it as is.
 *
 * The app's session IS the API session: ApiAuthService logs in here and every domain service of the app is a client
 * of `POST /api/rpc` (rpc-services.ts, decision D13).
 */
@Injectable({ providedIn: 'root' })
export class CharalesApi {
  private http = inject(HttpClient);
  private store = inject(SessionStore);
  private router = inject(Router);
  private notice = inject(AppNotice);

  /** The API session behind the cookie, or null when there is none (401). */
  async session(): Promise<AuthUser | null> {
    try {
      return await this.call(this.http.get<AuthUser>('/auth/session'));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return null;
      throw e;
    }
  }

  login(email: string, password: string): Promise<AuthUser> {
    return this.call(this.http.post<AuthUser>('/auth/login', { email, password }));
  }

  logout(): Promise<void> {
    return this.call(this.http.post<void>('/auth/logout', null));
  }

  /** HU-005: change with the current password; the API keeps this session and closes the others (D2). */
  changePassword(currentPassword: string, newPassword: string): Promise<void> {
    return this.call(
      this.http.post<void>('/auth/password', { currentPassword, newPassword }),
      true,
    );
  }

  /** HU-005: always succeeds the same way, whether the account exists or not (D7); 503 without mail transport. */
  requestPasswordReset(email: string): Promise<void> {
    return this.call(this.http.post<void>('/auth/password-reset/request', { email }));
  }

  /** HU-005 recovery and the initial access of new accounts (D3e): single-use token from the e-mail link. */
  confirmPasswordReset(token: string, newPassword: string): Promise<void> {
    return this.call(
      this.http.post<void>('/auth/password-reset/confirm', { token, newPassword }),
      true,
    );
  }

  /**
   * One domain operation, run by the API with this session (docs/API.md § Operaciones de dominio). Trailing
   * `undefined` arguments are dropped so the service's defaults apply on the server too. A 401 means the session
   * expired or was closed (HU-002.4): it is cleared and the user goes back to the login.
   */
  async rpc<T>(service: string, method: string, args: unknown[]): Promise<T> {
    const sent = [...args];
    while (sent.length && sent.at(-1) === undefined) sent.pop();
    try {
      const { result, mailPending } = await this.call(
        this.http.post<{ result: T; mailPending?: boolean }>('/api/rpc', {
          service,
          method,
          args: sent,
        }),
        true,
      );
      if (mailPending) this.notice.show(MAIL_PENDING_NOTICE);
      return result;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401 && this.store.user()) {
        this.store.set(null);
        void this.router.navigate(['/login'], {
          queryParams: { expired: 1, returnUrl: this.router.url },
        });
      }
      throw e;
    }
  }

  async players(): Promise<Player[]> {
    return (await this.call(this.http.get<JugadorRow[]>('/api/jugadores'))).map(toPlayer);
  }

  async categories(): Promise<Category[]> {
    return (await this.call(this.http.get<CategoriaRow[]>('/api/categorias'))).map(toCategory);
  }

  private async call<T>(request: Observable<T>, operation = false): Promise<T> {
    try {
      return await firstValueFrom(request.pipe(timeout(NO_ANSWER_MS)));
    } catch (e) {
      if (e instanceof TimeoutError)
        throw new ApiError(new HttpErrorResponse({ status: 0 }), operation);
      throw e instanceof HttpErrorResponse ? new ApiError(e, operation) : e;
    }
  }
}

/** ROB-013: longer than the proxies wait for the API (Apache 30 s, nginx 60 s); without one, nothing else ends it. */
const NO_ANSWER_MS = 90_000;

/** No answer from the API: connection cut or none (0), proxy error (502, 504), proxy with the API down (503, no JSON). */
const UNREACHABLE = [0, 502, 503, 504];
/**
 * ROB-002: after these a write may have been saved, so «inténtalo de nuevo» made people duplicate it. Measured with
 * Apache 2.4 (docs/auditoria-robustez/10-cierre-integral.md): 502 comes AFTER handing the request to the API (it died, or
 * passed ProxyTimeout); with the API down it is 503, and nothing was sent.
 */
const OUTCOME_UNKNOWN = [0, 502, 504];
export const OUTCOME_UNKNOWN_MESSAGE =
  'No se recibió la respuesta del servidor. Si estabas guardando, puede que sí se haya guardado: revisa la información antes de volver a intentarlo.';

/** HTTP failure with the API's Spanish message (`{ error }`), or a clear one when the API is unreachable. */
export class ApiError extends Error {
  readonly status: number;
  /** `operation`: it may write, so its outcome is unknown when no answer came back (OUTCOME_UNKNOWN). */
  constructor(response: HttpErrorResponse, operation = false) {
    const body = response.error as { error?: unknown } | null;
    super(
      operation && OUTCOME_UNKNOWN.includes(response.status)
        ? OUTCOME_UNKNOWN_MESSAGE
        : UNREACHABLE.includes(response.status) && typeof body?.error !== 'string'
          ? 'No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.'
          : typeof body?.error === 'string'
            ? body.error
            : UNEXPECTED_MESSAGE,
    );
    this.status = response.status;
  }
}

// Wire format of the lab endpoints: rows exactly as MariaDB returns them (docs/API.md § Práctica). They are mapped
// to the existing models here, at the edge (MARIADB.md § 8.2); the rest of the app only sees Player / Category.

interface JugadorRow {
  id: number;
  identificador: string;
  nombre: string;
  apellido_paterno: string;
  apellido_materno: string | null;
  fecha_nacimiento: string;
  sexo: Player['sex'];
  telefono: string | null;
  email: string | null;
  direccion: string | null;
  estatus: Player['status'];
  creado_en: string;
  actualizado_en: string;
}

interface CategoriaRow {
  id: number;
  temporada_id: number | null;
  nombre: string;
  edad_minima: number;
  edad_maxima: number;
  cupo_maximo: number | null;
  activo: number;
  creado_en: string;
  actualizado_en: string;
}

/** MariaDB DATETIME 'YYYY-MM-DD HH:MM:SS' → model DateTime 'YYYY-MM-DDTHH:MM:SS' (same wall clock, no zone). */
const dateTime = (value: string) => value.replace(' ', 'T');

function toPlayer(r: JugadorRow): Player {
  return {
    id: r.id,
    identifier: r.identificador,
    firstName: r.nombre,
    lastName1: r.apellido_paterno,
    lastName2: r.apellido_materno,
    birthDate: r.fecha_nacimiento,
    sex: r.sexo,
    phone: r.telefono,
    email: r.email,
    address: r.direccion,
    status: r.estatus,
    createdAt: dateTime(r.creado_en),
    updatedAt: dateTime(r.actualizado_en),
  };
}

function toCategory(r: CategoriaRow): Category {
  return {
    id: r.id,
    seasonId: r.temporada_id,
    name: r.nombre,
    minAge: r.edad_minima,
    maxAge: r.edad_maxima,
    maxCapacity: r.cupo_maximo,
    active: Boolean(r.activo),
    createdAt: dateTime(r.creado_en),
    updatedAt: dateTime(r.actualizado_en),
  };
}
