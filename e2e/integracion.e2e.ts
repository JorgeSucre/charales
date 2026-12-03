/**
 * Pruebas de integración frontend ↔ API ↔ MariaDB (docs/pruebas-integracion/). Cada caso INT-### maneja la interfaz
 * Angular real (build de producción, Chrome headless) contra la API real y una base MariaDB temporal `ef_int_*` con los
 * datos ficticios de demostración, y comprueba el resultado directamente en MariaDB con SELECT de sólo lectura.
 *
 *   npm run e2e                                    # junto con app.e2e.ts
 *   INT_EVIDENCIAS=docs/pruebas-integracion/evidencias node --test e2e/integracion.e2e.ts   # guarda capturas y SQL
 *
 * Igual que app.e2e.ts: el build se sirve en el mismo origen que la API (proxy de /api y /auth). El proxy además
 * registra cada llamada a la API (método, ruta, servicio.operación, estado HTTP) y permite inyectar fallas
 * controladas (500, API caída) sin tocar ningún servicio compartido. Los registros creados llevan la marca
 * QA_INT_2026_### (o el correo qa_int_2026_###@example.test en los nombres de persona, que no admiten dígitos).
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request, type Server } from 'node:http';
import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { openTestDb, type TestDb } from '../api/test-db.ts';
import { chromeAvailable, openBrowser, type Page } from './browser.ts';

const DIST = new URL('../dist/project/browser/', import.meta.url).pathname;
const EVID = process.env['INT_EVIDENCIAS'];
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.json': 'application/json',
};
const PRODUCTION_HEADERS: Record<string, string> = Object.fromEntries(
  [
    ...readFileSync('deploy/nginx/security-headers.conf', 'utf8').matchAll(
      /^add_header (\S+) "([^"]*)" always;$/gm,
    ),
  ].map((m) => [m[1]!, m[2]!]),
);

let t: TestDb;
let web: Server;
let app: string;
let page: Page;
let apiBase = '';

/** Lo que vio el proxy: cada petición a la API, en orden. */
interface Call {
  method: string;
  path: string;
  op: string | null;
  status: number;
}
let calls: Call[] = [];
/** Falla controlada para la siguiente petición que cumpla `when` (sólo en este proxy de prueba). */
let fault: {
  when: (path: string, op: string | null) => boolean;
  status: number;
  type: string;
  body: string;
} | null = null;

function serve(): Server {
  return createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (/^\/(api|auth|health)(\/|$)/.test(path)) {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks);
        let op: string | null = null;
        if (path === '/api/rpc')
          try {
            const j = JSON.parse(body.toString());
            op = `${j.service}.${j.method}`;
          } catch {
            op = '(cuerpo inválido)';
          }
        const call: Call = { method: req.method ?? '', path, op, status: 0 };
        calls.push(call);
        if (fault?.when(path, op)) {
          const f = fault;
          fault = null;
          call.status = f.status;
          res.writeHead(f.status, { 'Content-Type': f.type });
          res.end(f.body);
          return;
        }
        const api = new URL(apiBase);
        const upstream = request(
          {
            host: api.hostname,
            port: api.port,
            path: req.url,
            method: req.method,
            headers: req.headers,
          },
          (r) => {
            call.status = r.statusCode ?? 502;
            res.writeHead(r.statusCode ?? 502, r.headers);
            r.pipe(res);
          },
        );
        // La API no responde (caída): lo mismo que contestaría Apache/nginx, un 502 sin detalles.
        upstream.on('error', () => {
          call.status = 502;
          res.writeHead(502, { 'Content-Type': 'text/html' });
          res.end('<html><body><h1>502 Bad Gateway</h1></body></html>');
        });
        upstream.end(body);
      });
      return;
    }
    const file = join(DIST, path);
    const target = existsSync(file) && extname(file) ? file : join(DIST, 'index.html');
    res.writeHead(200, {
      'Content-Type': TYPES[extname(target)] ?? 'application/octet-stream',
      ...PRODUCTION_HEADERS,
    });
    res.end(readFileSync(target));
  }).listen(0, '127.0.0.1');
}

// ---------------------------------------------------------------------------------------------- evidencias

type Category = 'consultas' | 'registros' | 'actualizaciones' | 'errores';
interface Evidence {
  id: string;
  category: Category;
  title: string;
  sql: { query: string; params: unknown[]; rows: unknown[] }[];
  calls: Call[];
  notes: string[];
  screenshots: string[];
  status?: 'APROBADA' | 'FALLIDA';
  error?: string;
}
const evidence: Evidence[] = [];
let current: Evidence | null = null;

/** Un caso INT-###: registra SQL, llamadas a la API, capturas y su resultado real (también si falla). */
function caso(id: string, category: Category, title: string, body: () => Promise<void>): void {
  test(`${id} ${title}`, async () => {
    current = { id, category, title, sql: [], calls: [], notes: [], screenshots: [] };
    evidence.push(current);
    calls = [];
    try {
      await body();
      current.status = 'APROBADA';
    } catch (e) {
      current.status = 'FALLIDA';
      current.error = (e as Error).message.slice(0, 2000);
      await shot('fallo').catch(() => undefined);
      throw e;
    } finally {
      current.calls = calls.filter((c) => c.path !== '/auth/session' || c.status !== 200);
      fault = null;
      apiBase = t.base;
    }
  });
}

/** SELECT de verificación (sólo lectura): se guarda la consulta y lo que devolvió MariaDB. */
async function sql<T = Record<string, unknown>>(
  query: string,
  params: unknown[] = [],
): Promise<T[]> {
  assert.match(query.trim(), /^SELECT\b/i, 'la verificación sólo usa SELECT');
  const rows = [...(await t.db.query(query, params))].map((r) => ({ ...r }));
  current?.sql.push({ query, params, rows: JSON.parse(JSON.stringify(rows, bigints)) });
  return rows as T[];
}
const bigints = (_: string, v: unknown) => (typeof v === 'bigint' ? Number(v) : v);
const note = (text: string) => current?.notes.push(text);

async function shot(name = ''): Promise<void> {
  if (!EVID || !current) return;
  const dir = join(EVID, current.category);
  mkdirSync(dir, { recursive: true });
  const file = `${current.id}${name ? `-${name}` : ''}.png`;
  writeFileSync(join(dir, file), await page.screenshot());
  current.screenshots.push(`${current.category}/${file}`);
}

// ---------------------------------------------------------------------------------------------- navegador

const settled = `document.querySelector('main') && !document.querySelector('[role=status]')?.textContent?.includes('Cargando')`;

/** Funciones auxiliares dentro de la página: llenan controles como lo haría el usuario (eventos input/change). */
const HELPERS = `
  const el = (n) => document.querySelector('[formcontrolname="' + n + '"], [name="' + n + '"]');
  const set = (n, v) => { const i = typeof n === 'string' ? el(n) : n; if (!i) throw new Error('no existe el control ' + n);
    if (i.type === 'checkbox') { if (i.checked !== v) i.click(); return; }
    i.value = v; i.dispatchEvent(new Event(i.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); };
  const choose = (n, text) => { const s = typeof n === 'string' ? el(n) : n; if (!s) throw new Error('no existe el control ' + n);
    const i = [...s.options].findIndex((o) => o.text.includes(text)); if (i < 0) throw new Error('sin opción «' + text + '» en ' + n);
    s.selectedIndex = i; s.dispatchEvent(new Event('change', { bubbles: true })); };
  const button = (text, scope = document) => { const b = [...scope.querySelectorAll('button')].find((x) => x.textContent.trim() === text);
    if (!b) throw new Error('no existe el botón «' + text + '»'); b.click(); };
  const submit = (sel = 'form') => document.querySelector(sel + ' button[type=submit]').click();
  const row = (text) => [...document.querySelectorAll('main tbody tr')].find((r) => r.textContent.includes(text));
`;
/** Ejecuta `code` en la página; un error dentro (control u opción inexistente) llega aquí con su mensaje. */
async function ui<T = unknown>(code: string): Promise<T> {
  const r = await page.eval<{ ok: T } | { err: string }>(
    `(() => { try { ${HELPERS} return { ok: (() => { ${code} })() }; } catch (e) { return { err: String(e && e.message || e) }; } })()`,
  );
  if ('err' in r) throw new Error(`En la página: ${r.err}`);
  return r.ok;
}
const text = (sel = 'main') =>
  page.eval<string>(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? ''`);
const alertText = `document.querySelector('main .alert')?.textContent?.trim()`;
/** Espera el aviso del formulario (correcto o error) y exige el tipo `kind`; si llega el otro, falla con su texto. */
async function alert(kind: 'ok' | 'error'): Promise<string> {
  await page.until(
    `document.querySelector('main .alert.ok, main .alert.error, main [aria-invalid=true]')`,
    10_000,
  );
  const got = await page.eval<{ kind: string; text: string }>(`(() => {
    const a = document.querySelector('main .alert.ok, main .alert.error');
    if (a) return { kind: a.classList.contains('ok') ? 'ok' : 'error', text: a.textContent.trim() };
    return { kind: 'campo', text: [...document.querySelectorAll('main [aria-invalid=true]')].map((i) => (i.getAttribute('formcontrolname') ?? i.name) + ': ' + (document.getElementById(i.getAttribute('aria-describedby') ?? '')?.textContent ?? '')).join(' | ') };
  })()`);
  assert.equal(
    got.kind,
    kind,
    `se esperaba un aviso «${kind}» y la página mostró ${got.kind}: ${got.text}`,
  );
  return got.text;
}

async function logoutAll(): Promise<void> {
  await page.goto(`${app}/forgot-password`);
  await page.eval(`fetch('/auth/logout', { method: 'POST' }).then(() => sessionStorage.clear())`);
}

async function login(email: string, password = 'demo1234'): Promise<void> {
  await logoutAll();
  await page.size(1280, 900);
  await page.goto(`${app}/login`);
  await page.until(`document.querySelector('input[type=email]')`);
  await ui(`set(document.querySelector('input[type=email]'), ${JSON.stringify(email)});
    set(document.querySelector('input[type=password]'), ${JSON.stringify(password)});
    document.querySelector('button[type=submit]').click();`);
  await page.until(`!location.pathname.startsWith('/login')`);
  await page.until(settled);
}

async function open(path: string, ready = settled): Promise<void> {
  await page.goto(`${app}${path}`);
  await page.until(ready, 10_000);
}

/** Número que muestra la página en «Mostrando N …». */
const shown = () =>
  page.eval<number>(
    `Number(document.querySelector('.list-meta strong')?.textContent.replace(/\\D/g, '') ?? NaN)`,
  );

/** Expresión (para `page.until`) de la fila de la tabla que contiene `text`. */
const rowWith = (text: string) =>
  `[...document.querySelectorAll('main tbody tr')].find((r) => r.textContent.includes(${JSON.stringify(text)}))`;
const opsSeen = () => calls.filter((c) => c.op).map((c) => `${c.op} → ${c.status}`);
const assertNoConsoleErrors = () => assert.deepEqual(page.errors(), [], 'errores en la consola');

before(async () => {
  assert.ok(chromeAvailable(), 'Google Chrome no encontrado (CHROME_PATH)');
  assert.ok(existsSync(join(DIST, 'index.html')), 'Falta el build: npm run build');
  t = await openTestDb('ef_int', { realClock: true });
  apiBase = t.base;
  web = serve();
  await new Promise((resolve) => web.once('listening', resolve));
  app = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
  page = await openBrowser();
});

after(async () => {
  if (EVID) {
    mkdirSync(join(EVID, 'reportes'), { recursive: true });
    writeFileSync(
      join(EVID, 'reportes', 'int-resultados.json'),
      JSON.stringify(
        { database: t?.name, ejecutado: new Date().toISOString(), casos: evidence },
        null,
        2,
      ) + '\n',
    );
  }
  await page?.close();
  web?.close();
  await t?.close();
});

// Identificadores creados por la suite (se informan al final, en la evidencia de cada caso).
const ids: Record<string, number> = {};

// ================================================================================================ A. CONSULTA

caso(
  'INT-001',
  'consultas',
  'Autenticación: inicio de sesión por el formulario crea la sesión en MariaDB',
  async () => {
    await login('admin@example.com');
    assert.equal(await page.eval('location.pathname'), '/admin/dashboard');
    const [s] = await sql(
      `SELECT s.id, u.email, s.cerrada_en, s.expira_en > NOW() AS vigente
       FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id
      WHERE u.email = ? ORDER BY s.id DESC LIMIT 1`,
      ['admin@example.com'],
    );
    assert.ok(s, 'hay una sesión');
    assert.equal(s['cerrada_en'], null);
    assert.equal(Number(s['vigente']), 1);
    assert.ok(calls.some((c) => c.path === '/auth/login' && c.status === 200));
    await shot();
    assertNoConsoleErrors();
  },
);

caso('INT-002', 'consultas', 'Jugadores: la lista muestra lo que hay en MariaDB', async () => {
  await login('secretaria@example.com');
  await open('/admin/players', `document.querySelector('main tbody tr')`);
  const rows = await sql<{ nombre: string; apellido_paterno: string }>(
    'SELECT id, nombre, apellido_paterno, estatus FROM jugadores ORDER BY id',
  );
  const page_ = await text();
  const missing = rows.filter((r) => !page_.includes(`${r.nombre} ${r.apellido_paterno}`));
  assert.deepEqual(missing, [], 'cada jugador de la base aparece en la lista');
  assert.equal(await shown(), rows.length, '«Mostrando N» = COUNT(*)');
  assert.ok(opsSeen().some((o) => o.startsWith('PlayerService.search → 200')));
  await shot();
  assertNoConsoleErrors();
});

caso(
  'INT-003',
  'consultas',
  'Categorías: nombres, rangos de edad y cupo coinciden con MariaDB',
  async () => {
    await login('admin@example.com');
    await open('/sports/categories', `document.querySelector('main tbody tr')`);
    const rows = await sql<{ nombre: string; edad_minima: number; edad_maxima: number }>(
      'SELECT id, nombre, edad_minima, edad_maxima, cupo_maximo, activo FROM categorias ORDER BY id',
    );
    for (const r of rows) {
      const line = await ui<string>(`return row(${JSON.stringify(r.nombre)})?.innerText ?? ''`);
      assert.ok(line, `la categoría ${r.nombre} aparece`);
      assert.match(
        line,
        new RegExp(`${r.edad_minima}\\D+${r.edad_maxima}`),
        `edades de ${r.nombre}`,
      );
    }
    assert.ok(opsSeen().some((o) => o.startsWith('CategoryService.list → 200')));
    await shot();
    assertNoConsoleErrors();
  },
);

caso(
  'INT-004',
  'consultas',
  'Pagos y recibos: cada folio de MariaDB aparece con su importe',
  async () => {
    await login('secretaria@example.com');
    await open('/admin/billing/receipts', `document.querySelector('main tbody tr')`);
    const rows = await sql<{ folio: string; importe: string }>(
      'SELECT id, folio, importe, estado FROM pagos ORDER BY id',
    );
    const page_ = await text();
    for (const r of rows) assert.ok(page_.includes(r.folio), `folio ${r.folio}`);
    assert.ok(opsSeen().some((o) => o.startsWith('BillingService.receipts → 200')));
    await shot();
    assertNoConsoleErrors();
  },
);

caso(
  'INT-005',
  'consultas',
  'Portal del tutor: sólo ve a los hijos vinculados en tutor_jugador',
  async () => {
    await login('tutor@example.com');
    assert.equal(await page.eval('location.pathname'), '/portal');
    const mine = await sql<{ nombre: string; apellido_paterno: string }>(
      `SELECT j.id, j.nombre, j.apellido_paterno FROM tutor_jugador tj
       JOIN tutores t ON t.id = tj.tutor_id JOIN usuarios u ON u.id = t.usuario_id
       JOIN jugadores j ON j.id = tj.jugador_id WHERE u.email = ? ORDER BY j.id`,
      ['tutor@example.com'],
    );
    const others = await sql<{ nombre: string; apellido_paterno: string }>(
      `SELECT j.id, j.nombre, j.apellido_paterno FROM jugadores j WHERE j.id NOT IN (
       SELECT tj.jugador_id FROM tutor_jugador tj JOIN tutores t ON t.id = tj.tutor_id
         JOIN usuarios u ON u.id = t.usuario_id WHERE u.email = ?)`,
      ['tutor@example.com'],
    );
    await page.until(`document.querySelector('main .card, main article')`);
    const page_ = await text();
    for (const r of mine) assert.ok(page_.includes(r.nombre), `ve a ${r.nombre}`);
    for (const r of others)
      assert.ok(!page_.includes(`${r.nombre} ${r.apellido_paterno}`), `no ve a ${r.nombre}`);
    assert.ok(opsSeen().some((o) => o.startsWith('PortalService.overview → 200')));
    await shot();
    assertNoConsoleErrors();
  },
);

caso(
  'INT-006',
  'consultas',
  'Tablero: el indicador de jugadores activos coincide con MariaDB',
  async () => {
    await login('admin@example.com');
    await open('/admin/dashboard', `document.querySelector('main .kpi')`);
    const [{ n }] = await sql<{ n: number }>(
      "SELECT COUNT(*) AS n FROM jugadores WHERE estatus = 'ACTIVO'",
    );
    const kpis = await page.eval<string[]>(
      `[...document.querySelectorAll('main .kpi')].map((k) => k.innerText.replace(/\\s+/g, ' '))`,
    );
    note(`Indicadores mostrados: ${kpis.join(' | ')}`);
    const active = kpis.find((k) => /jugadores activos/i.test(k));
    assert.ok(active, 'hay un indicador de jugadores activos');
    assert.match(active, new RegExp(`\\b${Number(n)}\\b`));
    assert.ok(opsSeen().some((o) => o.startsWith('ReportService.dashboard → 200')));
    await shot();
    assertNoConsoleErrors();
  },
);

// ================================================================================================ B. REGISTRO

/** Datos ficticios de la suite (los nombres de persona no admiten dígitos: la marca va en el correo y la dirección). */
const QA = {
  player: { firstName: 'Qaint', lastName1: 'Registro', lastName2: 'Integracion' },
  playerEmail: 'qa_int_2026_007@example.test',
  season: 'QA_INT_2026_009 Temporada',
  category: 'QA_INT_2026_010 Sub-11',
  venue: 'QA_INT_2026_011 Cancha',
  opponent: 'QA_INT_2026_017 Rival',
  notice: 'QA_INT_2026_018 Aviso de prueba',
};
const QA_PLAYER = `${QA.player.firstName} ${QA.player.lastName1}`;

caso(
  'INT-007',
  'registros',
  'Jugadores: alta por el formulario y persistencia en jugadores',
  async () => {
    await login('secretaria@example.com');
    await open('/admin/players/new', `document.querySelector('[formcontrolname=firstName]')`);
    const [{ n: before }] = await sql<{ n: number }>('SELECT COUNT(*) AS n FROM jugadores');
    await ui(`set('firstName', ${JSON.stringify(QA.player.firstName)});
    set('lastName1', ${JSON.stringify(QA.player.lastName1)});
    set('lastName2', ${JSON.stringify(QA.player.lastName2)});
    set('birthDate', '2016-05-05'); set('sex', 'M');
    set('email', ${JSON.stringify(QA.playerEmail)}); set('address', 'QA_INT_2026_007 Calle de prueba 1');`);
    await shot('formulario');
    await ui(`submit()`);
    await page.until(`/^\\/admin\\/players\\/\\d+$/.test(location.pathname)`, 10_000);
    ids['jugador'] = Number((await page.eval<string>('location.pathname')).split('/').pop());
    const [row] = await sql(
      `SELECT id, identificador, nombre, apellido_paterno, apellido_materno, fecha_nacimiento, sexo, email,
            direccion, estatus FROM jugadores WHERE id = ?`,
      [ids['jugador']],
    );
    assert.deepEqual(
      {
        nombre: row!['nombre'],
        paterno: row!['apellido_paterno'],
        materno: row!['apellido_materno'],
        nacimiento: String(row!['fecha_nacimiento']).slice(0, 10),
        email: row!['email'],
        estatus: row!['estatus'],
      },
      {
        nombre: 'Qaint',
        paterno: 'Registro',
        materno: 'Integracion',
        nacimiento: '2016-05-05',
        email: QA.playerEmail,
        estatus: 'ACTIVO',
      },
    );
    assert.ok(row!['identificador'], 'identificador generado');
    const [{ n: afterCount }] = await sql<{ n: number }>('SELECT COUNT(*) AS n FROM jugadores');
    assert.equal(Number(afterCount), Number(before) + 1, 'exactamente un registro nuevo');
    assert.match(await text(), /Qaint Registro/, 'el expediente lo muestra');
    assert.ok(opsSeen().includes('PlayerService.create → 200'));
    note(`jugadores.id creado: ${ids['jugador']}`);
    await shot();
    assertNoConsoleErrors();
  },
);

caso(
  'INT-008',
  'registros',
  'Tutores: alta con vínculo al jugador (tutores + tutor_jugador)',
  async () => {
    assert.ok(ids['jugador'], 'depende de INT-007');
    await login('secretaria@example.com');
    await open('/admin/tutors', `document.querySelector('main h1')`);
    await ui(`button('Registrar tutor')`);
    await page.until(`document.querySelector('[formcontrolname=firstName]')`);
    await ui(`set('firstName', 'Qaint'); set('lastName1', 'Tutora'); set('phone', '5550000011');
    set('email', 'qa_int_2026_008@example.test'); set('address', 'QA_INT_2026_008 Calle de prueba 2');
    if (!document.querySelector('.link-row')) button('Agregar otro jugador');`);
    await page.until(`document.querySelector('.link-row select')`);
    await ui(`const r = document.querySelector('.link-row');
    choose(r.querySelector('select'), 'Registro'); set(r.querySelector('[formcontrolname=relationship]'), 'Madre');
    set(r.querySelector('[formcontrolname=isPrimary]'), true);`);
    await shot('formulario');
    await ui(`submit('main form')`);
    assert.match(await alert('ok'), /guardad|registrad/i);
    const [tutor] = await sql(
      'SELECT id, nombre, apellido_paterno, telefono, email, direccion FROM tutores WHERE email = ?',
      ['qa_int_2026_008@example.test'],
    );
    assert.ok(tutor, 'tutor en MariaDB');
    ids['tutor'] = Number(tutor['id']);
    const links = await sql(
      'SELECT tutor_id, jugador_id, parentesco, es_contacto_principal FROM tutor_jugador WHERE tutor_id = ?',
      [ids['tutor']],
    );
    assert.deepEqual(
      links.map((l) => [
        Number(l['jugador_id']),
        l['parentesco'],
        Number(l['es_contacto_principal']),
      ]),
      [[ids['jugador'], 'Madre', 1]],
    );
    assert.equal(tutor['telefono'], '5550000011');
    note(`tutores.id creado: ${ids['tutor']}`);
    await shot();
    assertNoConsoleErrors();
  },
);

caso('INT-009', 'registros', 'Temporadas: alta y persistencia en temporadas', async () => {
  await login('admin@example.com');
  await open('/admin/seasons', `document.querySelector('main h1')`);
  await ui(`button('Nueva temporada')`);
  await page.until(`document.querySelector('[formcontrolname=name]')`);
  await ui(`set('name', ${JSON.stringify(QA.season)}); set('startDate', '2027-08-01'); set('endDate', '2028-07-31');
    set('active', true); set('isCurrent', false);`);
  await ui(`submit('main form')`);
  assert.match(await alert('ok'), /guardad/i);
  const [row] = await sql(
    'SELECT id, nombre, fecha_inicio, fecha_fin, activa, es_actual FROM temporadas WHERE nombre = ?',
    [QA.season],
  );
  assert.ok(row);
  ids['temporada'] = Number(row['id']);
  assert.equal(String(row['fecha_inicio']).slice(0, 10), '2027-08-01');
  assert.equal(String(row['fecha_fin']).slice(0, 10), '2028-07-31');
  assert.equal(Number(row['es_actual']), 0, 'no reemplaza a la temporada actual');
  const [{ n }] = await sql<{ n: number }>(
    'SELECT COUNT(*) AS n FROM temporadas WHERE es_actual = 1',
  );
  assert.equal(Number(n), 1, 'sigue habiendo una sola temporada actual');
  assert.match(await text(), new RegExp(QA.season));
  await shot();
  assertNoConsoleErrors();
});

caso('INT-010', 'registros', 'Categorías: alta en la temporada actual', async () => {
  await login('admin@example.com');
  const [season] = await sql('SELECT id, nombre FROM temporadas WHERE es_actual = 1');
  ids['temporadaActual'] = Number(season!['id']);
  await open('/sports/categories', `document.querySelector('main h1')`);
  await ui(`button('Nueva categoría')`);
  await page.until(`document.querySelector('[formcontrolname=name]')`);
  await ui(`choose('seasonId', ${JSON.stringify(season!['nombre'])}); set('name', ${JSON.stringify(QA.category)});
    set('minAge', '9'); set('maxAge', '11'); set('maxCapacity', '20');`);
  await ui(`submit('main form')`);
  assert.match(await alert('ok'), /guardad/i);
  const [row] = await sql(
    'SELECT id, temporada_id, nombre, edad_minima, edad_maxima, cupo_maximo, activo FROM categorias WHERE nombre = ?',
    [QA.category],
  );
  assert.ok(row);
  ids['categoria'] = Number(row['id']);
  assert.deepEqual(
    [
      Number(row['temporada_id']),
      row['edad_minima'],
      row['edad_maxima'],
      row['cupo_maximo'],
      Number(row['activo']),
    ],
    [ids['temporadaActual'], 9, 11, 20, 1],
  );
  await shot();
  assertNoConsoleErrors();
});

caso('INT-011', 'registros', 'Sedes: alta y persistencia en sedes', async () => {
  await login('admin@example.com');
  await open('/sports/venues', `document.querySelector('main tbody tr')`);
  const before = await shown();
  await ui(`button('Nueva sede')`);
  await page.until(`document.querySelector('[formcontrolname=name]')`);
  await ui(
    `set('name', ${JSON.stringify(QA.venue)}); set('location', 'Calle de prueba 14'); set('reference', 'QA');`,
  );
  await ui(`submit('#venue-form')`);
  assert.equal(await alert('ok'), 'Sede guardada.');
  await page.until(
    `document.querySelector('main').innerText.includes(${JSON.stringify(QA.venue)})`,
  );
  const [row] = await sql(
    'SELECT id, nombre, ubicacion, referencia, activo FROM sedes WHERE nombre = ?',
    [QA.venue],
  );
  assert.ok(row);
  ids['sede'] = Number(row['id']);
  assert.deepEqual(
    [row['ubicacion'], row['referencia'], Number(row['activo'])],
    ['Calle de prueba 14', 'QA', 1],
  );
  assert.equal(await shown(), before + 1, 'la lista se recargó con la sede nueva');
  await shot();
  assertNoConsoleErrors();
});

caso(
  'INT-012',
  'registros',
  'Inscripción anual: inscripción y su cargo (inscripciones + cargos)',
  async () => {
    assert.ok(ids['jugador'] && ids['temporada'], 'depende de INT-007 e INT-009');
    await login('secretaria@example.com');
    await open('/admin/enrollments', `document.querySelector('main h1')`);
    await ui(`button('Nueva inscripción')`);
    await page.until(`document.querySelector('[formcontrolname=playerId] option:nth-child(2)')`);
    await ui(`choose('playerId', 'Registro'); choose('seasonId', ${JSON.stringify(QA.season)});
    set('enrolledOn', '2026-12-01'); set('amount', '850'); set('status', 'ACTIVA');
    choose('conceptId', 'Inscrip');`);
    await page.until(`document.querySelector('[formcontrolname=dueDate]')`);
    await ui(`set('dueDate', '2026-12-15');`);
    await shot('formulario');
    await ui(`submit('main form')`);
    assert.match(await alert('ok'), /inscri/i);
    const [ins] = await sql(
      'SELECT id, jugador_id, temporada_id, fecha_inscripcion, monto, estatus FROM inscripciones WHERE jugador_id = ? AND temporada_id = ?',
      [ids['jugador'], ids['temporada']],
    );
    assert.ok(ins, 'inscripción en MariaDB');
    ids['inscripcion'] = Number(ins['id']);
    assert.deepEqual([Number(ins['monto']), ins['estatus']], [850, 'ACTIVA']);
    const [cargo] = await sql(
      `SELECT c.id, c.jugador_id, c.temporada_id, c.monto_original, c.estado, c.fecha_vencimiento, k.nombre AS concepto
       FROM cargos c JOIN conceptos_cobro k ON k.id = c.concepto_id
      WHERE c.jugador_id = ? AND c.temporada_id = ?`,
      [ids['jugador'], ids['temporada']],
    );
    assert.ok(cargo, 'cargo de inscripción generado en la misma operación');
    ids['cargo'] = Number(cargo['id']);
    assert.deepEqual(
      [Number(cargo['monto_original']), String(cargo['fecha_vencimiento']).slice(0, 10)],
      [850, '2026-12-15'],
    );
    await shot();
    assertNoConsoleErrors();
  },
);

/** Confirmación propia de la app (shared/confirm-dialog.ts): la acepta y devuelve la pregunta. */
async function confirmDialog(): Promise<string> {
  await page.until(`document.querySelector('dialog.confirm-dialog[open]')`);
  const q = await page.eval<string>(
    `document.querySelector('dialog.confirm-dialog .dialog-desc').textContent.trim()`,
  );
  await page.eval(
    `document.querySelector('dialog.confirm-dialog button[data-confirm=accept]').click()`,
  );
  await page.until(`!document.querySelector('dialog.confirm-dialog[open]')`);
  return q;
}

caso(
  'INT-013',
  'registros',
  'Pagos: pago total del cargo de inscripción (pagos + pago_aplicacion + cargo pagado)',
  async () => {
    assert.ok(ids['cargo'], 'depende de INT-012');
    await login('secretaria@example.com');
    await open(
      '/admin/billing/payments/new',
      `document.querySelector('select[name=player] option:nth-child(2)')`,
    );
    await ui(`choose(document.querySelector('select[name=player]'), 'Registro')`);
    const charge = `[...document.querySelectorAll('label.check')].find((l) => /Inscrip/.test(l.textContent))`;
    await page.until(charge);
    await ui(`${charge}.querySelector('input').click(); set('amount', '850');`);
    await shot('formulario');
    await ui(`submit('main form')`);
    assert.match(await confirmDialog(), /¿Registrar el pago por \$850/);
    await page.until(`document.querySelector('.alert.ok')?.textContent.includes('folio')`, 10_000);
    const folio = (
      await page.eval<string>(`document.querySelector('.alert.ok').textContent`)
    ).match(/folio (\S+)\./)![1]!;
    const [pago] = await sql(
      'SELECT id, folio, jugador_id, importe, forma_pago, estado FROM pagos WHERE folio = ?',
      [folio],
    );
    assert.ok(pago);
    ids['pago'] = Number(pago['id']);
    assert.deepEqual(
      [Number(pago['jugador_id']), Number(pago['importe']), pago['estado']],
      [ids['jugador'], 850, 'APLICADO'],
    );
    const apps = await sql(
      'SELECT pago_id, cargo_id, importe_aplicado FROM pago_aplicacion WHERE pago_id = ?',
      [ids['pago']],
    );
    assert.deepEqual(
      apps.map((a) => [Number(a['cargo_id']), Number(a['importe_aplicado'])]),
      [[ids['cargo'], 850]],
    );
    const [cargo] = await sql('SELECT id, monto_original, estado FROM cargos WHERE id = ?', [
      ids['cargo'],
    ]);
    assert.equal(cargo!['estado'], 'PAGADO', 'el cargo queda pagado');
    note(`pagos.id ${ids['pago']}, folio ${folio}`);
    await shot();
    assertNoConsoleErrors();
  },
);

caso(
  'INT-014',
  'registros',
  'Jugador → categoría: asignación desde el expediente (jugador_categoria)',
  async () => {
    assert.ok(ids['jugador'] && ids['categoria'], 'depende de INT-007 e INT-010');
    await login('secretaria@example.com');
    await open(`/admin/players/${ids['jugador']}`, `document.querySelector('[role=tab]')`);
    await ui(
      `[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent.includes('Categorías')).click()`,
    );
    await page.until(`document.querySelector('select[name=cat]')`);
    await ui(`choose(document.querySelector('select[name=cat]'), ${JSON.stringify(QA.category)});
    set(document.querySelector('#record-panel input[name=date]'), '2026-12-01');`);
    await shot('formulario');
    await ui(
      `document.querySelector('select[name=cat]').closest('form').querySelector('button[type=submit]').click()`,
    );
    await alert('ok');
    const rows = await sql(
      'SELECT jugador_id, categoria_id, fecha_inicio, fecha_fin FROM jugador_categoria WHERE jugador_id = ?',
      [ids['jugador']],
    );
    assert.deepEqual(
      rows.map((r) => [
        Number(r['categoria_id']),
        String(r['fecha_inicio']).slice(0, 10),
        r['fecha_fin'],
      ]),
      [[ids['categoria'], '2026-12-01', null]],
    );
    await shot();
    assertNoConsoleErrors();
  },
);

caso(
  'INT-015',
  'registros',
  'Sesiones de entrenamiento: programar sesión (sesiones_entrenamiento)',
  async () => {
    assert.ok(ids['categoria'] && ids['sede'], 'depende de INT-010 e INT-011');
    await login('admin@example.com');
    await open('/sports/trainings', `document.querySelector('main h1')`);
    await ui(`button('Programar sesión')`);
    await page.until(`document.querySelector('#program-form select[name=cat]')`);
    await ui(`choose('cat', ${JSON.stringify(QA.category)});`);
    await ui(`set('date', '2026-12-01'); set('start', '08:00'); set('end', '09:30');
    choose('venue', ${JSON.stringify(QA.venue)}); set('obj', 'QA_INT_2026_015 Control orientado');`);
    await shot('formulario');
    await ui(`submit('#program-form')`);
    await alert('ok');
    const [s] = await sql(
      `SELECT id, categoria_id, sede_id, fecha, hora_inicio, hora_fin, estado, objetivo
       FROM sesiones_entrenamiento WHERE categoria_id = ?`,
      [ids['categoria']],
    );
    assert.ok(s, 'sesión en MariaDB');
    ids['sesion'] = Number(s['id']);
    assert.deepEqual(
      [
        Number(s['sede_id']),
        String(s['fecha']).slice(0, 10),
        String(s['hora_inicio']).slice(0, 5),
        String(s['hora_fin']).slice(0, 5),
        s['objetivo'],
      ],
      [ids['sede'], '2026-12-01', '08:00', '09:30', 'QA_INT_2026_015 Control orientado'],
    );
    await shot();
    assertNoConsoleErrors();
  },
);

caso(
  'INT-016',
  'registros',
  'Asistencias: captura de asistencia de la sesión (asistencias)',
  async () => {
    assert.ok(ids['sesion'] && ids['jugador'], 'depende de INT-014 e INT-015');
    await login('admin@example.com');
    await open(
      `/sports/trainings/${ids['sesion']}`,
      `document.querySelector('input[type=radio][name=a${ids['jugador']}]')`,
    );
    await ui(
      `document.querySelector('input[type=radio][name=a${ids['jugador']}][value=PRESENTE]').click()`,
    );
    await shot('formulario');
    await ui(
      `[...document.querySelectorAll('main button')].find((b) => b.textContent.includes('Guardar asistencia') && !b.disabled).click()`,
    );
    await alert('ok');
    const rows = await sql(
      'SELECT id, sesion_entrenamiento_id, jugador_id, estado, registrado_por FROM asistencias WHERE sesion_entrenamiento_id = ?',
      [ids['sesion']],
    );
    assert.deepEqual(
      rows.map((r) => [Number(r['jugador_id']), r['estado']]),
      [[ids['jugador'], 'PRESENTE']],
    );
    assert.ok(rows[0]!['registrado_por'], 'registra quién capturó');
    await shot();
    assertNoConsoleErrors();
  },
);

caso(
  'INT-017',
  'registros',
  'Partidos: alta de rival y programación del partido (rivales + partidos)',
  async () => {
    assert.ok(ids['sede'], 'depende de INT-011');
    await login('admin@example.com');
    await open('/sports/matches', `document.querySelector('main h1')`);
    await ui(`button('Nuevo rival')`);
    await page.until(`document.querySelector('input[name=oname]')`);
    await ui(`set('oname', ${JSON.stringify(QA.opponent)}); set('ocontact', '5550000020');`);
    await page.until(`!document.querySelector('#opponent-form button[type=submit]').disabled`);
    await ui(`submit('#opponent-form')`);
    await alert('ok');
    const [rival] = await sql('SELECT id, nombre FROM rivales WHERE nombre = ?', [QA.opponent]);
    assert.ok(rival, 'rival en MariaDB');
    ids['rival'] = Number(rival['id']);
    await ui(`button('Programar partido')`);
    await page.until(`document.querySelector('select[name=cc] option:nth-child(2)')`);
    await ui(`const cc = el('cc'); cc.selectedIndex = 1; cc.dispatchEvent(new Event('change', { bubbles: true }));
    choose('opp', ${JSON.stringify(QA.opponent)}); set('date', '2026-12-01'); set('time', '10:00');
    choose('venue', ${JSON.stringify(QA.venue)}); set('ha', 'LOCAL');`);
    await shot('formulario');
    await page.until(`!document.querySelector('#schedule-form button[type=submit]').disabled`);
    await ui(`submit('#schedule-form')`);
    await alert('ok');
    const [m] = await sql(
      'SELECT id, competencia_categoria_id, rival_id, sede_id, fecha, hora, local_visitante, estado FROM partidos WHERE rival_id = ?',
      [ids['rival']],
    );
    assert.ok(m, 'partido en MariaDB');
    ids['partido'] = Number(m['id']);
    assert.deepEqual(
      [
        Number(m['sede_id']),
        String(m['fecha']).slice(0, 10),
        String(m['hora']).slice(0, 5),
        m['local_visitante'],
        m['estado'],
      ],
      [ids['sede'], '2026-12-01', '10:00', 'LOCAL', 'PROGRAMADO'],
    );
    await shot();
    assertNoConsoleErrors();
  },
);

caso(
  'INT-018',
  'registros',
  'Avisos: alta publicada para la categoría de prueba (avisos + aviso_destinatario)',
  async () => {
    assert.ok(ids['categoria'], 'depende de INT-010');
    await login('admin@example.com');
    await open('/admin/notices', `document.querySelector('main h1')`);
    await ui(`button('Nuevo aviso')`);
    await page.until(`document.querySelector('input[name=title]')`);
    await ui(`set('title', ${JSON.stringify(QA.notice)}); set('message', 'Mensaje ficticio de la prueba de integración.');
    const cats = el('cats'); const o = [...cats.options].find((x) => x.text.includes(${JSON.stringify(QA.category)}));
    if (!o) throw new Error('sin la categoría de prueba'); o.selected = true; cats.dispatchEvent(new Event('change', { bubbles: true }));
    set('pub', true);`);
    await shot('formulario');
    await ui(`submit('main form')`);
    await alert('ok');
    const [aviso] = await sql(
      'SELECT id, titulo, publicado, creado_por FROM avisos WHERE titulo = ?',
      [QA.notice],
    );
    assert.ok(aviso, 'aviso en MariaDB');
    ids['aviso'] = Number(aviso['id']);
    assert.equal(Number(aviso['publicado']), 1);
    const dest = await sql(
      'SELECT aviso_id, categoria_id, tutor_id, entrenador_id, tipo_audiencia FROM aviso_destinatario WHERE aviso_id = ?',
      [ids['aviso']],
    );
    assert.deepEqual(
      dest.map((d) => Number(d['categoria_id'])),
      [ids['categoria']],
    );
    await shot();
    assertNoConsoleErrors();
  },
);

caso(
  'INT-019',
  'registros',
  'Uniformes: pedido con su cargo (pedidos_uniforme + detalle_uniforme + cargos)',
  async () => {
    assert.ok(ids['jugador'], 'depende de INT-007');
    await login('admin@example.com');
    await open('/admin/uniforms/orders', `document.querySelector('main h1')`);
    await ui(`button('Nuevo pedido')`);
    await page.until(`document.querySelector('[formcontrolname=variantId] option:nth-child(2)')`);
    const variant = await ui<string>(`choose('playerId', 'Registro');
    const v = el('variantId'); v.selectedIndex = 1; v.dispatchEvent(new Event('change', { bubbles: true }));
    set('quantity', '2'); submit('#order-form'); return v.options[1].text.trim();`);
    note(`Variante elegida: ${variant}`);
    await page.until(
      `[...document.querySelectorAll('main button')].some((b) => b.textContent.includes('Crear pedido y cargo'))`,
    );
    await shot('formulario');
    await ui(
      `[...document.querySelectorAll('main button')].find((b) => b.textContent.includes('Crear pedido y cargo')).click()`,
    );
    await alert('ok');
    const [p] = await sql(
      'SELECT id, jugador_id, estado, cargo_id FROM pedidos_uniforme WHERE jugador_id = ?',
      [ids['jugador']],
    );
    assert.ok(p, 'pedido en MariaDB');
    ids['pedido'] = Number(p['id']);
    const det = await sql(
      'SELECT pedido_id, variante_id, cantidad, precio_unitario FROM detalle_uniforme WHERE pedido_id = ?',
      [ids['pedido']],
    );
    assert.equal(det.length, 1);
    assert.equal(det[0]!['cantidad'], 2);
    const [c] = await sql('SELECT id, monto_original, estado FROM cargos WHERE id = ?', [
      p['cargo_id'],
    ]);
    assert.ok(c, 'cargo vinculado');
    assert.equal(
      Number(c['monto_original']),
      2 * Number(det[0]!['precio_unitario']),
      'cargo = cantidad × precio histórico',
    );
    await shot();
    assertNoConsoleErrors();
  },
);

// ================================================================================================ C. ACTUALIZACIÓN

/** Huella de las filas que NO son el registro de prueba: una actualización no debe tocar otras filas. */
async function othersFingerprint(table: string, id: number): Promise<string> {
  const rows = [...(await t.db.query(`SELECT * FROM ${table} WHERE id <> ? ORDER BY id`, [id]))];
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256')
    .update(JSON.stringify(rows, bigints))
    .digest('hex')
    .slice(0, 16);
  note(`Huella de las demás filas de ${table} (${rows.length}): ${hash}`);
  return hash;
}

caso(
  'INT-020',
  'actualizaciones',
  'Jugadores: edición de teléfono y dirección persiste y no toca otros registros',
  async () => {
    assert.ok(ids['jugador'], 'depende de INT-007');
    const id = ids['jugador'];
    const others = await othersFingerprint('jugadores', id);
    await login('secretaria@example.com');
    await open(
      `/admin/players/${id}/edit`,
      `document.querySelector('[formcontrolname=firstName]')?.value === 'Qaint'`,
    );
    await ui(`set('phone', '5550000030'); set('address', 'QA_INT_2026_020 Calle editada 30');`);
    await shot('formulario');
    await ui(`submit()`);
    await page.until(`location.pathname === '/admin/players/${id}'`, 10_000);
    // Recarga completa: lo que se ve viene otra vez de la API, no del estado local.
    await open(
      `/admin/players/${id}`,
      `document.querySelector('main').innerText.includes('5550000030')`,
    );
    const [row] = await sql(
      'SELECT id, nombre, apellido_paterno, telefono, direccion, email, estatus, actualizado_en FROM jugadores WHERE id = ?',
      [id],
    );
    assert.deepEqual(
      [row!['telefono'], row!['direccion'], row!['nombre'], row!['email']],
      ['5550000030', 'QA_INT_2026_020 Calle editada 30', 'Qaint', QA.playerEmail],
    );
    assert.equal(
      await othersFingerprint('jugadores', id),
      others,
      'las demás filas de jugadores no cambiaron',
    );
    assert.ok(opsSeen().includes('PlayerService.update → 200'));
    await shot();
    assertNoConsoleErrors();
  },
);

caso(
  'INT-021',
  'actualizaciones',
  'Sedes: edición y desactivación persisten en sedes',
  async () => {
    assert.ok(ids['sede'], 'depende de INT-011');
    const others = await othersFingerprint('sedes', ids['sede']);
    await login('admin@example.com');
    await open('/sports/venues', `document.querySelector('main tbody tr')`);
    await ui(`button('Editar', row(${JSON.stringify(QA.venue)}))`);
    await page.until(
      `document.querySelector('[formcontrolname=name]')?.value === ${JSON.stringify(QA.venue)}`,
    );
    await ui(`set('location', 'Calle editada 31'); set('reference', 'QA_INT_2026_021');`);
    await ui(`submit('#venue-form')`);
    assert.equal(await alert('ok'), 'Sede guardada.');
    let [row] = await sql(
      'SELECT id, nombre, ubicacion, referencia, activo FROM sedes WHERE id = ?',
      [ids['sede']],
    );
    assert.deepEqual(
      [row!['ubicacion'], row!['referencia'], Number(row!['activo'])],
      ['Calle editada 31', 'QA_INT_2026_021', 1],
    );
    await page.until(`document.querySelector('main').innerText.includes('Calle editada 31')`);
    await ui(`button('Desactivar', row(${JSON.stringify(QA.venue)}))`);
    assert.equal(await alert('ok'), 'Estado actualizado.');
    [row] = await sql('SELECT id, nombre, ubicacion, referencia, activo FROM sedes WHERE id = ?', [
      ids['sede'],
    ]);
    assert.equal(Number(row!['activo']), 0, 'desactivada (no se borra)');
    await page.until(`${rowWith(QA.venue)}?.textContent.includes('Inactiva')`);
    assert.equal(await othersFingerprint('sedes', ids['sede']), others);
    await shot();
    assertNoConsoleErrors();
  },
);

caso('INT-022', 'actualizaciones', 'Categorías: edición del cupo máximo persiste', async () => {
  assert.ok(ids['categoria'], 'depende de INT-010');
  const others = await othersFingerprint('categorias', ids['categoria']);
  await login('admin@example.com');
  await open('/sports/categories', `document.querySelector('main tbody tr')`);
  await ui(`button('Editar', row(${JSON.stringify(QA.category)}))`);
  await page.until(
    `document.querySelector('[formcontrolname=name]')?.value === ${JSON.stringify(QA.category)}`,
  );
  await ui(`set('maxCapacity', '25');`);
  await ui(`submit('main form')`);
  await alert('ok');
  const [row] = await sql(
    'SELECT id, nombre, edad_minima, edad_maxima, cupo_maximo FROM categorias WHERE id = ?',
    [ids['categoria']],
  );
  assert.deepEqual([row!['cupo_maximo'], row!['edad_minima'], row!['edad_maxima']], [25, 9, 11]);
  assert.equal(await othersFingerprint('categorias', ids['categoria']), others);
  await shot();
  assertNoConsoleErrors();
});

caso(
  'INT-023',
  'actualizaciones',
  'Tutores: edición del teléfono persiste sin perder el vínculo',
  async () => {
    assert.ok(ids['tutor'], 'depende de INT-008');
    await login('secretaria@example.com');
    await open('/admin/tutors', `document.querySelector('main tbody tr')`);
    await ui(`button('Editar', row('qa_int_2026_008@example.test') ?? row('Tutora'))`);
    await page.until(`document.querySelector('[formcontrolname=phone]')?.value === '5550000011'`);
    await ui(`set('phone', '5550000033');`);
    await ui(`submit('main form')`);
    await alert('ok');
    const [row] = await sql('SELECT id, nombre, telefono, email FROM tutores WHERE id = ?', [
      ids['tutor'],
    ]);
    assert.equal(row!['telefono'], '5550000033');
    const links = await sql(
      'SELECT tutor_id, jugador_id, parentesco, es_contacto_principal FROM tutor_jugador WHERE tutor_id = ?',
      [ids['tutor']],
    );
    assert.deepEqual(
      links.map((l) => [Number(l['jugador_id']), l['parentesco']]),
      [[ids['jugador'], 'Madre']],
      'el vínculo sigue',
    );
    await shot();
    assertNoConsoleErrors();
  },
);

caso(
  'INT-024',
  'actualizaciones',
  'Jugadores: cambio de estatus con confirmación y bitácora (historial_estatus)',
  async () => {
    assert.ok(ids['jugador'], 'depende de INT-007');
    const id = ids['jugador'];
    await login('secretaria@example.com');
    await open(`/admin/players/${id}`, `document.querySelector('[role=tab]')`);
    await ui(
      `[...document.querySelectorAll('[role=tab]')].find((b) => /estatus/i.test(b.textContent)).click()`,
    );
    await page.until(`document.querySelector('select[name=status]')`);
    await ui(
      `set('status', 'BAJA_TEMPORAL'); set('statusReason', 'QA_INT_2026_024 Prueba de estatus');`,
    );
    await ui(
      `[...document.querySelectorAll('button[type=submit]')].find((b) => b.textContent.includes('Cambiar estatus')).click()`,
    );
    assert.match(await confirmDialog(), /¿Cambiar el estatus de Qaint/);
    await alert('ok');
    const [row] = await sql('SELECT id, estatus FROM jugadores WHERE id = ?', [id]);
    assert.equal(row!['estatus'], 'BAJA_TEMPORAL');
    const hist = await sql(
      'SELECT jugador_id, estatus_anterior, estatus_nuevo, motivo, cambiado_por FROM historial_estatus WHERE jugador_id = ?',
      [id],
    );
    assert.deepEqual(
      hist.map((h) => [h['estatus_anterior'], h['estatus_nuevo'], h['motivo']]),
      [
        [null, 'ACTIVO', 'Alta'],
        ['ACTIVO', 'BAJA_TEMPORAL', 'QA_INT_2026_024 Prueba de estatus'],
      ],
      'el alta (INT-007) y este cambio, en orden',
    );
    await shot();
    assertNoConsoleErrors();
  },
);

caso(
  'INT-025',
  'actualizaciones',
  'Partidos: registro del resultado persiste goles y estado',
  async () => {
    assert.ok(ids['partido'], 'depende de INT-017');
    await login('admin@example.com');
    await open('/sports/matches', `document.querySelector('main tbody tr')`);
    await page.until(rowWith(QA.opponent));
    await ui(`button('Resultado', row(${JSON.stringify(QA.opponent)}))`);
    await page.until(`document.querySelector('input[name=gf]')`);
    await ui(`set('gf', '3'); set('ga', '1');`);
    await shot('formulario');
    await ui(`submit('#match-action-form')`);
    await alert('ok');
    const [m] = await sql(
      'SELECT id, goles_favor, goles_contra, estado FROM partidos WHERE id = ?',
      [ids['partido']],
    );
    assert.deepEqual([m!['goles_favor'], m!['goles_contra'], m!['estado']], [3, 1, 'JUGADO']);
    await shot();
    assertNoConsoleErrors();
  },
);

// ================================================================================================ D. ELIMINACIÓN

/**
 * Las entidades no se borran (se desactivan, como la sede de INT-021). La única eliminación física que expone la UI
 * es quitar un jugador del formulario del tutor: el puente RPC borra esa fila de tutor_jugador. Sólo con datos QA.
 */
caso(
  'INT-026',
  'actualizaciones',
  'Eliminación: quitar a un jugador del tutor borra sólo ese vínculo (tutor_jugador)',
  async () => {
    assert.ok(ids['tutor'] && ids['jugador'], 'depende de INT-007 e INT-008');
    await login('secretaria@example.com');
    // Un segundo jugador de prueba, para que el tutor conserve al menos uno (regla de HU-011).
    await open('/admin/players/new', `document.querySelector('[formcontrolname=firstName]')`);
    await ui(`set('firstName', 'Qaint'); set('lastName1', 'Segundo'); set('birthDate', '2017-03-03');
    set('email', 'qa_int_2026_026@example.test'); submit();`);
    await page.until(`/^\\/admin\\/players\\/\\d+$/.test(location.pathname)`, 10_000);
    ids['jugador2'] = Number((await page.eval<string>('location.pathname')).split('/').pop());
    const editTutor = async () => {
      await open('/admin/tutors', `document.querySelector('main tbody tr')`);
      await ui(`button('Editar', row('qa_int_2026_008@example.test') ?? row('Tutora'))`);
      await page.until(`document.querySelector('.link-row select')?.value`);
    };
    await editTutor();
    await ui(`button('Agregar otro jugador')`);
    await page.until(`document.querySelectorAll('.link-row').length === 2`);
    await ui(`const r = document.querySelectorAll('.link-row')[1];
    choose(r.querySelector('select'), 'Segundo'); set(r.querySelector('[formcontrolname=relationship]'), 'Tía');`);
    await ui(`submit('main form')`);
    await alert('ok');
    let links = await sql(
      'SELECT tutor_id, jugador_id, parentesco, es_contacto_principal FROM tutor_jugador WHERE tutor_id = ? ORDER BY jugador_id',
      [ids['tutor']],
    );
    assert.deepEqual(
      links.map((l) => Number(l['jugador_id'])),
      [ids['jugador'], ids['jugador2']],
      'precondición: dos vínculos',
    );
    const otherLinks = await t.db.query(
      'SELECT * FROM tutor_jugador WHERE tutor_id <> ? ORDER BY tutor_id, jugador_id',
      [ids['tutor']],
    );
    await editTutor();
    await page.until(`document.querySelectorAll('.link-row').length === 2`);
    await ui(`const r = [...document.querySelectorAll('.link-row')].find((x) => x.querySelector('select').selectedOptions[0]?.text.includes('Segundo'));
    button('Quitar', r);`);
    await page.until(`document.querySelectorAll('.link-row').length === 1`);
    await shot('formulario');
    await ui(`submit('main form')`);
    await alert('ok');
    links = await sql(
      'SELECT tutor_id, jugador_id, parentesco, es_contacto_principal FROM tutor_jugador WHERE tutor_id = ?',
      [ids['tutor']],
    );
    assert.deepEqual(
      links.map((l) => [
        Number(l['jugador_id']),
        l['parentesco'],
        Number(l['es_contacto_principal']),
      ]),
      [[ids['jugador'], 'Madre', 1]],
      'sólo se borró el vínculo quitado',
    );
    const [p2] = await sql(
      'SELECT id, nombre, apellido_paterno, estatus FROM jugadores WHERE id = ?',
      [ids['jugador2']],
    );
    assert.ok(p2, 'el jugador sigue existiendo: se borró la relación, no la persona');
    assert.deepEqual(
      JSON.parse(
        JSON.stringify(
          await t.db.query(
            'SELECT * FROM tutor_jugador WHERE tutor_id <> ? ORDER BY tutor_id, jugador_id',
            [ids['tutor']],
          ),
          bigints,
        ),
      ),
      JSON.parse(JSON.stringify(otherLinks, bigints)),
      'los vínculos de otros tutores no cambiaron',
    );
    note(`jugadores.id creado: ${ids['jugador2']} (se conserva como dato de prueba)`);
    await shot();
    assertNoConsoleErrors();
  },
);

// ================================================================================================ D. MANEJO DE ERRORES

/** El rechazo que muestra la página: aviso de error del formulario o errores junto a los campos. */
async function rejection(): Promise<{ kind: string; text: string }> {
  await page.until(`document.querySelector('main .alert.error, main [aria-invalid=true]')`, 10_000);
  return page.eval(`(() => {
    const a = document.querySelector('main .alert.error');
    if (a) return { kind: 'error', text: a.textContent.trim() };
    return { kind: 'campo', text: [...document.querySelectorAll('main [aria-invalid=true]')].map((i) => (i.getAttribute('formcontrolname') ?? i.name) + ': ' + (document.getElementById(i.getAttribute('aria-describedby') ?? '')?.textContent.trim() ?? '')).join(' | ') };
  })()`);
}
/** Lo que el usuario nunca debe ver: rastros internos del servidor o de la base. */
const INTERNALS =
  /(\bat \S+\.(ts|js|mjs):\d+|SELECT |INSERT |errno|ER_[A-Z_]+|\/srv\/|node_modules|TypeError|stack|<html)/i;
async function assertNoInternals(): Promise<void> {
  const shownText = await text();
  assert.doesNotMatch(shownText, INTERNALS, 'la página no muestra detalles internos');
}
/** Una petición a la API desde la página (mismo origen, con la cookie de la sesión del navegador). */
const fetchApi = (path: string, body: string | null, method = 'POST') =>
  page.eval<{ status: number; body: { error?: string; result?: unknown } | null }>(`
    fetch(${JSON.stringify(path)}, { method: ${JSON.stringify(method)}, headers: { 'Content-Type': 'application/json' }${body === null ? '' : `, body: ${JSON.stringify(body)}`} })
      .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }))`);

caso(
  'INT-027',
  'errores',
  'Formulario incompleto: el alta de jugador vacía no envía nada y señala los campos',
  async () => {
    await login('secretaria@example.com');
    await open('/admin/players/new', `document.querySelector('[formcontrolname=firstName]')`);
    const [{ n: before }] = await sql<{ n: number }>('SELECT COUNT(*) AS n FROM jugadores');
    calls = [];
    await ui(`submit()`);
    const r = await rejection();
    note(`Mostrado: ${r.text}`);
    assert.equal(r.kind, 'campo');
    assert.match(r.text, /firstName: .*obligatorio/);
    assert.match(r.text, /lastName1: .*obligatorio/);
    assert.match(r.text, /birthDate: .*obligatori/);
    assert.equal(
      await page.eval('document.activeElement?.getAttribute("formcontrolname")'),
      'firstName',
      'el foco va al primer campo inválido',
    );
    assert.equal(
      calls.filter((c) => c.op === 'PlayerService.create').length,
      0,
      'no se llamó a la API',
    );
    const [{ n: afterCount }] = await sql<{ n: number }>('SELECT COUNT(*) AS n FROM jugadores');
    assert.equal(Number(afterCount), Number(before));
    assert.equal(
      await page.eval('location.pathname'),
      '/admin/players/new',
      'sigue en el formulario',
    );
    await shot();
    assertNoConsoleErrors();
  },
);

caso(
  'INT-028',
  'errores',
  'Datos inválidos: teléfono mal formado y edades invertidas se rechazan sin escribir',
  async () => {
    await login('admin@example.com');
    await open('/admin/players/new', `document.querySelector('[formcontrolname=firstName]')`);
    await ui(
      `set('firstName', 'Qaint'); set('lastName1', 'Invalido'); set('birthDate', '2016-01-01'); set('phone', '12ab');`,
    );
    calls = [];
    await ui(`submit()`);
    const r1 = await rejection();
    note(`Teléfono: ${r1.text}`);
    assert.match(r1.text, /phone: .+/);
    assert.equal(calls.filter((c) => c.op === 'PlayerService.create').length, 0);
    await shot('telefono');
    await open('/sports/categories', `document.querySelector('main h1')`);
    await ui(`button('Nueva categoría')`);
    await page.until(`document.querySelector('[formcontrolname=name]')`);
    const [{ n: before }] = await sql<{ n: number }>('SELECT COUNT(*) AS n FROM categorias');
    await ui(`const s = el('seasonId'); s.selectedIndex = 1; s.dispatchEvent(new Event('change', { bubbles: true }));
    set('name', 'QA_INT_2026_028 Invertida'); set('minAge', '12'); set('maxAge', '9');`);
    await ui(`submit('main form')`);
    const r2 = await rejection();
    note(`Edades: ${r2.kind} → ${r2.text}`);
    assert.match(r2.text, /edad/i);
    const [{ n: afterCount }] = await sql<{ n: number }>('SELECT COUNT(*) AS n FROM categorias');
    assert.equal(Number(afterCount), Number(before), 'no se creó la categoría');
    await assertNoInternals();
    await shot('edades');
    assertNoConsoleErrors();
  },
);

caso(
  'INT-029',
  'errores',
  'Correo duplicado: crear una cuenta con un correo existente se rechaza con mensaje claro',
  async () => {
    await login('admin@example.com');
    await open('/admin/users', `document.querySelector('main tbody tr')`);
    const [{ n: before }] = await sql<{ n: number }>('SELECT COUNT(*) AS n FROM usuarios');
    await ui(`button('Nueva cuenta')`);
    await page.until(`document.querySelector('[formcontrolname=email]')`);
    await ui(
      `set('firstName', 'Qaint'); set('lastName', 'Duplicado'); set('email', 'secretaria@example.com'); choose('roleId', 'Secretar');`,
    );
    calls = [];
    await ui(`submit('main form')`);
    const r = await rejection();
    note(`Mostrado: ${r.text}`);
    assert.equal(r.kind, 'error');
    assert.equal(r.text, 'Ya existe un usuario con ese correo.');
    assert.deepEqual(opsSeen(), ['UserService.save → 400']);
    const [{ n: afterCount }] = await sql<{ n: number }>('SELECT COUNT(*) AS n FROM usuarios');
    assert.equal(Number(afterCount), Number(before));
    assert.equal(
      await page.eval(`document.querySelector('[formcontrolname=email]').value`),
      'secretaria@example.com',
      'el formulario conserva lo escrito',
    );
    await shot();
    assertNoConsoleErrors();
  },
);

caso(
  'INT-030',
  'errores',
  'Registro inexistente: el expediente de un jugador que no existe muestra un mensaje, no rompe la página',
  async () => {
    await login('secretaria@example.com');
    const [{ m }] = await sql<{ m: number }>('SELECT MAX(id) + 1000 AS m FROM jugadores');
    await page.goto(`${app}/admin/players/${Number(m)}`);
    await page.until(`document.querySelector('main .alert.error')`, 10_000);
    const msg = await page.eval<string>(
      `document.querySelector('main .alert.error').textContent.trim()`,
    );
    note(`Mostrado: ${msg}`);
    assert.match(msg, /inexistente/i);
    const statuses = calls.filter((c) => c.op?.startsWith('PlayerService.')).map((c) => c.status);
    note(
      `Estado HTTP de la API: ${statuses.join(', ')} (contrato: 400 = regla de negocio; 404 sólo para operaciones o rutas que no existen)`,
    );
    assert.ok(statuses.every((s) => s === 400));
    await assertNoInternals();
    await shot();
    assertNoConsoleErrors();
  },
);

caso(
  'INT-031',
  'errores',
  'Sesión expirada (30 min sin uso): la siguiente operación lleva al login y no escribe',
  async () => {
    await login('admin@example.com');
    await open('/sports/venues', `document.querySelector('main tbody tr')`);
    await ui(`button('Nueva sede')`);
    await page.until(`document.querySelector('[formcontrolname=name]')`);
    await ui(`set('name', 'QA_INT_2026_031 Sede expirada');`);
    // Precondición controlada, sólo en la base temporal: la sesión lleva 31 minutos sin uso.
    await t.db.query(
      `UPDATE sesiones s JOIN usuarios u ON u.id = s.usuario_id SET s.ultimo_uso_en = NOW() - INTERVAL 31 MINUTE
      WHERE u.email = 'admin@example.com' AND s.cerrada_en IS NULL`,
    );
    note(
      'Precondición: UPDATE sesiones SET ultimo_uso_en = NOW() - INTERVAL 31 MINUTE (sólo en la base temporal ef_int_*)',
    );
    calls = [];
    await ui(`submit('#venue-form')`);
    await page.until(`location.pathname === '/login'`, 10_000);
    const search = await page.eval<string>('location.search');
    assert.match(search, /expired=1/);
    assert.deepEqual(opsSeen(), ['VenueService.save → 401']);
    await page.until(`document.querySelector('main, body').innerText.match(/sesión/i)`);
    note(`Login muestra: ${(await text('body')).split('\n').find((l) => /sesi[oó]n/i.test(l))}`);
    const rows = await sql('SELECT id FROM sedes WHERE nombre = ?', [
      'QA_INT_2026_031 Sede expirada',
    ]);
    assert.equal(rows.length, 0, 'nada escrito');
    await shot();
    assertNoConsoleErrors();
  },
);

caso(
  'INT-032',
  'errores',
  'Usuario sin permisos (tutor): la ruta lleva a «sin permiso» y la API responde 403 sin escribir',
  async () => {
    await login('tutor@example.com');
    await page.goto(`${app}/admin/players`);
    await page.until(`location.pathname === '/forbidden'`, 10_000);
    await page.until(settled);
    await shot('ruta');
    const [{ n: before }] = await sql<{ n: number }>('SELECT COUNT(*) AS n FROM jugadores');
    const r = await fetchApi(
      '/api/rpc',
      JSON.stringify({
        service: 'PlayerService',
        method: 'create',
        args: [{ firstName: 'Qaint', lastName1: 'Sinpermiso', birthDate: '2016-01-01' }],
      }),
    );
    note(`POST /api/rpc PlayerService.create como tutor → ${r.status} ${JSON.stringify(r.body)}`);
    assert.equal(r.status, 403);
    assert.equal(r.body?.error, 'No tienes permiso para realizar esta acción.');
    const [{ n: afterCount }] = await sql<{ n: number }>('SELECT COUNT(*) AS n FROM jugadores');
    assert.equal(Number(afterCount), Number(before));
    assertNoConsoleErrors();
  },
);

caso(
  'INT-033',
  'errores',
  'HTTP 400: cuerpo mal formado y datos inválidos reciben un mensaje en español sin detalles internos',
  async () => {
    await login('admin@example.com');
    const bad = await fetchApi('/api/rpc', '{esto no es json');
    note(`JSON mal formado → ${bad.status} ${JSON.stringify(bad.body)}`);
    assert.equal(bad.status, 400);
    const invalid = await fetchApi(
      '/api/rpc',
      JSON.stringify({ service: 'VenueService', method: 'save', args: [{ name: '   ' }] }),
    );
    note(`Sede sin nombre → ${invalid.status} ${JSON.stringify(invalid.body)}`);
    assert.equal(invalid.status, 400);
    for (const b of [bad.body, invalid.body]) {
      assert.equal(typeof b?.error, 'string');
      assert.doesNotMatch(b!.error!, INTERNALS);
    }
    assertNoConsoleErrors();
  },
);

caso(
  'INT-034',
  'errores',
  'HTTP 401: sin sesión la API responde 401 y la interfaz lleva al login',
  async () => {
    await logoutAll();
    const r = await fetchApi(
      '/api/rpc',
      JSON.stringify({ service: 'PlayerService', method: 'search', args: [] }),
    );
    note(`POST /api/rpc sin sesión → ${r.status} ${JSON.stringify(r.body)}`);
    assert.equal(r.status, 401);
    assert.equal(r.body?.error, 'Tu sesión no está iniciada o ya expiró. Inicia sesión de nuevo.');
    await page.goto(`${app}/admin/players`);
    await page.until(`location.pathname === '/login'`, 10_000);
    await shot();
    assertNoConsoleErrors();
  },
);

caso('INT-035', 'errores', 'HTTP 404: operación y ruta inexistentes', async () => {
  await login('admin@example.com');
  const op = await fetchApi(
    '/api/rpc',
    JSON.stringify({ service: 'PlayerService', method: 'borrarTodo', args: [] }),
  );
  note(`Operación fuera de la lista → ${op.status} ${JSON.stringify(op.body)}`);
  assert.equal(op.status, 404);
  assert.equal(op.body?.error, 'Esa operación no está disponible.');
  const route = await fetchApi('/api/no-existe', null, 'GET');
  note(`GET /api/no-existe → ${route.status} ${JSON.stringify(route.body)}`);
  assert.equal(route.status, 404);
  assert.equal(route.body?.error, 'Recurso no encontrado.');
  assertNoConsoleErrors();
});

caso(
  'INT-036',
  'errores',
  'HTTP 409 (inyectado en el proxy): el formulario muestra el mensaje y conserva los datos',
  async () => {
    await login('admin@example.com');
    await open('/sports/venues', `document.querySelector('main tbody tr')`);
    await ui(`button('Nueva sede')`);
    await page.until(`document.querySelector('[formcontrolname=name]')`);
    await ui(`set('name', 'QA_INT_2026_036 Sede conflicto');`);
    // El mismo cuerpo que api/rpc.ts responde a un duplicado detectado por MariaDB (errno 1062).
    fault = {
      when: (_, op) => op === 'VenueService.save',
      status: 409,
      type: 'application/json; charset=utf-8',
      body: JSON.stringify({ error: 'Ya existe un registro con esos datos.' }),
    };
    note(
      'Falla controlada: el proxy de la prueba responde 409 a VenueService.save (la API no la recibe).',
    );
    await ui(`submit('#venue-form')`);
    const r = await rejection();
    assert.deepEqual(r, { kind: 'error', text: 'Ya existe un registro con esos datos.' });
    assert.equal(
      await page.eval(`document.querySelector('[formcontrolname=name]').value`),
      'QA_INT_2026_036 Sede conflicto',
    );
    assert.equal(
      (await sql('SELECT id FROM sedes WHERE nombre = ?', ['QA_INT_2026_036 Sede conflicto']))
        .length,
      0,
    );
    await shot();
    assertNoConsoleErrors();
  },
);

caso(
  'INT-037',
  'errores',
  'HTTP 500 (inyectado): la lista muestra un mensaje genérico con «Reintentar» y se recupera',
  async () => {
    await login('admin@example.com');
    fault = {
      when: (_, op) => op === 'VenueService.list',
      status: 500,
      type: 'text/html',
      body: '<html><body>Internal Server Error at /srv/charales/api/rpc.ts:123 SELECT * FROM sedes errno 1146</body></html>',
    };
    note(
      'Falla controlada: el proxy responde 500 con una página HTML con rastros internos a VenueService.list.',
    );
    await page.goto(`${app}/sports/venues`);
    await page.until(`document.querySelector('main .alert.error')`, 10_000);
    const msg = await page.eval<string>(
      `document.querySelector('main .alert.error').innerText.trim()`,
    );
    note(`Mostrado: ${msg}`);
    assert.match(msg, /Ocurrió un error inesperado/);
    await assertNoInternals();
    await shot('error');
    await ui(`button('Reintentar')`);
    await page.until(`document.querySelector('main tbody tr')`, 10_000);
    assert.ok(
      opsSeen().filter((o) => o === 'VenueService.list → 200').length >= 1,
      'el reintento llega a la API',
    );
    await shot('recuperada');
    // El 500 lo registra la consola del navegador como recurso fallido; no hay excepciones sin controlar.
    assert.deepEqual(
      page.errors().filter((e) => !/status of 500/.test(e)),
      [],
    );
  },
);

caso(
  'INT-038',
  'errores',
  'API no disponible: mensaje de conexión, sin escritura; al volver, un reintento guarda una sola vez',
  async () => {
    await login('admin@example.com');
    await open('/sports/venues', `document.querySelector('main tbody tr')`);
    await ui(`button('Nueva sede')`);
    await page.until(`document.querySelector('[formcontrolname=name]')`);
    await ui(`set('name', 'QA_INT_2026_038 Sede reintento');`);
    apiBase = 'http://127.0.0.1:9'; // puerto cerrado: la API «caída» sólo para este proxy de prueba
    note('Falla controlada: el proxy apunta a un puerto cerrado (127.0.0.1:9) → 502.');
    await ui(`submit('#venue-form')`);
    const r = await rejection();
    note(`Mostrado: ${r.text}`);
    assert.deepEqual(r, {
      kind: 'error',
      text: 'No se recibió la respuesta del servidor. Si estabas guardando, puede que sí se haya guardado: revisa la información antes de volver a intentarlo.',
    });
    assert.equal(
      (await sql('SELECT id FROM sedes WHERE nombre = ?', ['QA_INT_2026_038 Sede reintento']))
        .length,
      0,
    );
    await shot('caida');
    apiBase = t.base;
    await ui(`submit('#venue-form')`);
    assert.equal(await alert('ok'), 'Sede guardada.');
    const rows = await sql('SELECT id, nombre FROM sedes WHERE nombre = ?', [
      'QA_INT_2026_038 Sede reintento',
    ]);
    assert.equal(rows.length, 1, 'una sola sede tras el reintento');
    ids['sedeReintento'] = Number(rows[0]!['id']);
    await shot('recuperada');
    assert.deepEqual(
      page.errors().filter((e) => !/status of 502/.test(e)),
      [],
    );
  },
);

caso(
  'INT-039',
  'errores',
  'Doble envío: dos clics seguidos en «Guardar» o «Programar» crean un solo registro',
  async () => {
    assert.ok(ids['categoria'], 'depende de INT-010');
    await login('admin@example.com');
    // 1) Sesión de entrenamiento: sin regla de unicidad, un segundo envío duplicaba la sesión.
    await open('/sports/trainings', `document.querySelector('main h1')`);
    await ui(`button('Programar sesión')`);
    await page.until(`document.querySelector('#program-form select[name=cat]')`);
    await ui(`choose('cat', ${JSON.stringify(QA.category)});`);
    await ui(`set('date', '2026-12-02'); set('start', '07:00'); set('end', '08:00');
      choose('venue', 'QA_INT_2026_038'); set('obj', 'QA_INT_2026_039 Doble clic');`);
    await page.until(`!document.querySelector('#program-form button[type=submit]').disabled`);
    calls = [];
    await ui(
      `const b = document.querySelector('#program-form button[type=submit]'); b.click(); b.click();`,
    );
    await alert('ok');
    const sessions = await sql(
      'SELECT id, fecha, hora_inicio, objetivo FROM sesiones_entrenamiento WHERE objetivo = ?',
      ['QA_INT_2026_039 Doble clic'],
    );
    note(`Sesión: llamadas observadas ${opsSeen().join(', ')}`);
    assert.equal(
      calls.filter((c) => c.op === 'TrainingService.program').length,
      1,
      'una sola petición',
    );
    assert.equal(sessions.length, 1, 'una sola sesión en MariaDB');
    ids['sesionDobleClic'] = Number(sessions[0]!['id']);
    await shot('sesion');
    // 2) Sede: con regla de nombre único, el segundo envío mostraba un error aunque la sede sí se guardó.
    await open('/sports/venues', `document.querySelector('main tbody tr')`);
    await ui(`button('Nueva sede')`);
    await page.until(`document.querySelector('[formcontrolname=name]')`);
    await ui(`set('name', 'QA_INT_2026_039 Sede doble clic');`);
    await page.until(`!document.querySelector('#venue-form button[type=submit]').disabled`);
    calls = [];
    await ui(
      `const b = document.querySelector('#venue-form button[type=submit]'); b.click(); b.click();`,
    );
    assert.equal(await alert('ok'), 'Sede guardada.', 'el usuario ve el éxito, no un falso error');
    const rows = await sql('SELECT id FROM sedes WHERE nombre = ?', [
      'QA_INT_2026_039 Sede doble clic',
    ]);
    note(`Sede: llamadas observadas ${opsSeen().join(', ')}`);
    assert.equal(calls.filter((c) => c.op === 'VenueService.save').length, 1, 'una sola petición');
    assert.equal(rows.length, 1);
    ids['sedeDobleClic'] = Number(rows[0]!['id']);
    await shot('sede');
    assertNoConsoleErrors();
  },
);

caso(
  'INT-040',
  'errores',
  'Credenciales incorrectas: 401 con mensaje que no revela si la cuenta existe',
  async () => {
    await logoutAll();
    await page.goto(`${app}/login`);
    await page.until(`document.querySelector('input[type=email]')`);
    const attempt = async (email: string) => {
      await ui(`set(document.querySelector('input[type=email]'), ${JSON.stringify(email)});
      set(document.querySelector('input[type=password]'), 'incorrecta-123');
      document.querySelector('button[type=submit]').click();`);
      await page.until(`document.querySelector('.alert.error, [role=alert]')`);
      return page.eval<string>(
        `(document.querySelector('.alert.error, [role=alert]')).textContent.trim()`,
      );
    };
    const existing = await attempt('admin@example.com');
    await shot();
    await page.goto(`${app}/login`);
    await page.until(`document.querySelector('input[type=email]')`);
    const unknown = await attempt('qa_int_2026_040@example.test');
    note(`Cuenta existente: «${existing}» · inexistente: «${unknown}»`);
    assert.equal(existing, unknown, 'el mismo mensaje en ambos casos');
    assert.equal(await page.eval('location.pathname'), '/login');
    assert.deepEqual(
      calls.filter((c) => c.path === '/auth/login').map((c) => c.status),
      [401, 401],
    );
    assertNoConsoleErrors();
  },
);
