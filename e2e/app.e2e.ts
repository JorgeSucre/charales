/**
 * Browser E2E (HU-074, HU-071, HU-002/003): the production build served on the same origin as the API — as in
 * production — over a temporary MariaDB with the demo data, driven in a headless Chrome. Every role logs in through
 * the form and opens every page of its menu at phone, tablet and desktop widths: the page must load without errors,
 * without console exceptions and without horizontal scroll; the menu collapses on phones.
 *
 *   npm run e2e        # builds, then runs this file (needs MariaDB and Google Chrome; CHROME_PATH to override)
 * E2E_SHOTS=<dir> saves a screenshot of every page at each width.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request, type Server } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { openTestDb, type TestDb } from '../api/test-db.ts';
import { createApp, createPool } from '../api/server.ts';
import { chromeAvailable, openBrowser, type Page } from './browser.ts';

const DIST = new URL('../dist/project/browser/', import.meta.url).pathname;
const SHOTS = process.env['E2E_SHOTS'];
const WIDTHS = [375, 768, 1280] as const;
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

let t: TestDb;
let web: Server;
let app: string;
let page: Page;

/** Same origin: static build + reverse proxy of /api, /auth and /health to the API (what production needs). */
/** Where the proxy sends API requests; a test can point it at a new API process (restart). */
let apiBase = '';

/** The headers the production proxy sends: the CSP tested here on every page is the one that gets deployed. */
const PRODUCTION_HEADERS: Record<string, string> = Object.fromEntries(
  [
    ...readFileSync('deploy/nginx/security-headers.conf', 'utf8').matchAll(
      /^add_header (\S+) "([^"]*)" always;$/gm,
    ),
  ].map((m) => [m[1]!, m[2]!]),
);

function serve(): Server {
  return createServer((req, res) => {
    const api = new URL(apiBase);
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (/^\/(api|auth|health)(\/|$)/.test(path)) {
      const upstream = request(
        {
          host: api.hostname,
          port: api.port,
          path: req.url,
          method: req.method,
          headers: req.headers,
        },
        (r) => {
          res.writeHead(r.statusCode ?? 502, r.headers);
          r.pipe(res);
        },
      );
      req.pipe(upstream);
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

before(async () => {
  assert.ok(chromeAvailable(), 'Google Chrome no encontrado (CHROME_PATH)');
  assert.ok(existsSync(join(DIST, 'index.html')), 'Falta el build: npm run build');
  t = await openTestDb('ef_e2e', { realClock: true }); // the browser runs on its own, real clock
  apiBase = t.base;
  web = serve();
  await new Promise((resolve) => web.once('listening', resolve));
  app = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
  page = await openBrowser();
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
});
after(async () => {
  await page?.close();
  web?.close();
  await t?.close();
});

const settled = `document.querySelector('main') && !document.querySelector('[role=status]')?.textContent?.includes('Cargando')`;

/**
 * `settled` is true as soon as `<main>` has content, which at «/» can be before the guard's redirect to the role's home
 * ends: that redirect closes an open menu (a real behaviour, see shell.ts). A test that goes on to open one waits for
 * it: the cause of the intermittent focus failures measured in the 2026-11 series (13/40 rounds, on main too).
 */
const landed = `(${settled}) && location.pathname !== '/'`;

/** Ends any session (server and local copy) on the app's origin. */
async function logoutAll(): Promise<void> {
  await page.goto(`${app}/forgot-password`);
  await page.eval(`fetch('/auth/logout', { method: 'POST' }).then(() => sessionStorage.clear())`);
}

async function login(email: string): Promise<string> {
  await logoutAll();
  await page.size(1280, 900);
  await page.goto(`${app}/login`);
  await page.until(`document.querySelector('input[type=email]')`);
  await page.eval(`(() => {
    const set = (sel, v) => { const i = document.querySelector(sel); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); };
    set('input[type=email]', ${JSON.stringify(email)});
    set('input[type=password]', 'demo1234');
    document.querySelector('button[type=submit]').click();
  })()`);
  await page.until(`!location.pathname.startsWith('/login')`);
  await page.until(settled);
  return page.eval<string>('location.pathname');
}

async function check(path: string, width: number, who: string, home: string): Promise<string[]> {
  await page.size(width, 900);
  await page.goto(`${app}${path}`);
  await page.until(settled);
  const problems: string[] = [];
  const state = await page.eval<{
    path: string;
    overflow: number;
    alerts: string[];
    toggle: boolean;
    clipped: number;
    english: string | null;
    crest: boolean;
  }>(`({
    path: location.pathname,
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    alerts: [...document.querySelectorAll('.alert.error')].map((e) => e.textContent.trim()),
    toggle: !!document.querySelector('.menu-toggle')?.offsetParent,
    clipped: [...document.querySelectorAll('.kpi, .card')].filter((e) => e.scrollWidth > e.clientWidth + 1).length,
    crest: [...document.querySelectorAll('img[src$="CHCH23logo.webp"]')].some((i) => i.complete && i.naturalWidth > 0),
    english: (document.querySelector('main').innerText.match(/\\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun|Jan|Feb|Apr|May|Aug|Dec)\\b/) ?? [])[0] ?? null,
  })`);
  // '/' takes each session to its main page: Tablero, coach panel or portal (AuthService.homeUrl).
  if (state.path !== path && !(path === '/' && state.path === home))
    problems.push(`redirigió a ${state.path}`);
  if (state.overflow > 1) problems.push(`scroll horizontal de ${state.overflow}px`);
  if (state.alerts.length) problems.push(`error: ${state.alerts.join(' | ')}`);
  if (state.clipped) problems.push(`${state.clipped} tarjeta(s) con texto desbordado`);
  if (state.english) problems.push(`texto en inglés: «${state.english}»`);
  if (!state.crest) problems.push('el escudo no se cargó');
  if (width === 375 && !state.toggle) problems.push('el menú no se colapsa');
  if (width === 1280 && state.toggle) problems.push('botón de menú visible en escritorio');
  const errors = page.errors();
  if (errors.length) problems.push(`consola: ${errors.join(' | ').slice(0, 200)}`);
  if (SHOTS)
    writeFileSync(
      join(SHOTS, `${who}${path.replaceAll('/', '_') || '_inicio'}_${width}.png`),
      await page.screenshot(),
    );
  return problems.map((p) => `${who} ${path} @${width}: ${p}`);
}

const ROLES: [string, string][] = [
  ['admin@example.com', '/admin/dashboard'],
  ['secretaria@example.com', '/admin/dashboard'],
  ['coach@example.com', '/coach'],
  ['tutor@example.com', '/portal'],
  ['marta@example.com', '/coach'],
];

for (const [email, home] of ROLES) {
  test(`${email}: logs in through the form, lands on ${home} and every menu page works at 375/768/1280 px`, async () => {
    assert.equal(await login(email), home, 'HU-001: redirect by role');
    const links = await page.eval<string[]>(
      `[...new Set([...document.querySelectorAll('#nav-links a')].map((a) => a.getAttribute('href')))]`,
    );
    assert.ok(links.length >= 2, 'menu by role');
    const who = email.split('@')[0]!;
    const problems: string[] = [];
    for (const link of links)
      for (const width of WIDTHS) problems.push(...(await check(link, width, who, home)));
    assert.deepEqual(problems, []);
  });
}

test('HU-002/003: direct URLs are guarded by the server session — anonymous → login, tutor → forbidden, logout ends it', async () => {
  await logoutAll();
  await page.goto(`${app}/admin/players`);
  await page.until(`location.pathname === '/login'`);
  await login('tutor@example.com');
  await page.goto(`${app}/admin/players`);
  await page.until(`location.pathname === '/forbidden'`);
  await page.goto(`${app}/portal`);
  await page.until(settled);
  await page.eval(
    `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Salir').click()`,
  );
  await page.until(`location.pathname === '/login'`);
  await page.goto(`${app}/portal`);
  await page.until(`location.pathname === '/login'`);
  page.errors();
});

test('HU-004.3 / HU-002.4: an account deactivated on the server is sent to the login on its next navigation', async () => {
  await login('marta@example.com');
  const admin = await t.login('admin@example.com');
  await t.ok(t.call(admin, 'UserService', 'setActive', 6, false));
  await page.goto(`${app}/coach`);
  await page.until(`location.pathname === '/login' && location.search.includes('expired=1')`);
  await t.ok(t.call(admin, 'UserService', 'setActive', 6, true));
  page.errors();
});

test('skip link: away from Inicio it focuses <main> on the same page (with <base href="/">, #main meant /#main)', async () => {
  await login('admin@example.com');
  await page.goto(`${app}/account/password`);
  await page.until(settled);
  await page.eval(`document.querySelector('.skip-link').click()`);
  await new Promise((resolve) => setTimeout(resolve, 500)); // a navigation to /#main would have happened by now
  assert.equal(await page.eval<string>('location.pathname + location.hash'), '/account/password');
  assert.equal(await page.eval<string>('document.activeElement?.id'), 'main');
  page.errors();
});

test('HU-008 through the UI: the secretary registers a player with the form and it is stored in MariaDB', async () => {
  await login('secretaria@example.com');
  await page.goto(`${app}/admin/players/new`);
  await page.until(`document.querySelector('form input')`);
  const before = await t.count('SELECT COUNT(*) AS n FROM jugadores');
  await page.eval(`(() => {
    const set = (name, v) => { const i = document.querySelector('[formcontrolname=' + name + ']'); i.value = v; i.dispatchEvent(new Event(i.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); };
    set('firstName', 'Desde'); set('lastName1', 'Navegador'); set('birthDate', '2016-04-04');
    document.querySelector('form button[type=submit]').click();
  })()`);
  await page.until(`location.pathname !== '/admin/players/new'`, 8000);
  assert.equal(await t.count('SELECT COUNT(*) AS n FROM jugadores'), before + 1);
  assert.equal(
    await t.count(
      "SELECT COUNT(*) AS n FROM jugadores WHERE nombre = 'Desde' AND apellido_paterno = 'Navegador'",
    ),
    1,
  );
  assert.deepEqual(page.errors(), []);
});

const DETAILS: [string, string[]][] = [
  [
    'admin@example.com',
    [
      '/admin/players/1',
      '/admin/players/1/edit',
      '/admin/billing/receipts/1',
      '/sports/categories/1',
      '/sports/trainings/1',
      '/sports/competitions/1',
    ],
  ],
  ['coach@example.com', ['/coach/sessions/3']],
  ['tutor@example.com', ['/portal/children/1', '/portal/children/2']],
];

for (const [email, paths] of DETAILS) {
  test(`${email}: detail pages (record, receipt, attendance capture, child) work at 375/768/1280 px`, async () => {
    const home = await login(email);
    const who = email.split('@')[0]!;
    const problems: string[] = [];
    for (const path of paths)
      for (const width of WIDTHS) problems.push(...(await check(path, width, who, home)));
    assert.deepEqual(problems, []);
  });
}

test('HU-010 through the UI: changing the status asks for confirmation; dismissing it changes nothing', async () => {
  // Its own Chrome: after many navigations a long-lived headless tab dismisses confirm() by itself, before the
  // test can answer it. A fresh browser keeps this test independent of the ones before it.
  const shared = page;
  page = await openBrowser();
  try {
    await confirmationFlow();
  } finally {
    await page.close();
    page = shared;
  }
});

/** The in-app confirmation (shared/confirm-dialog.ts): waits for it, answers it and returns its question. */
async function answerConfirm(accept: boolean): Promise<string> {
  await page.until(`document.querySelector('dialog.confirm-dialog[open]')`);
  const question = await page.eval<string>(
    `document.querySelector('dialog.confirm-dialog .dialog-desc').textContent.trim()`,
  );
  await page.eval(
    `document.querySelector('dialog.confirm-dialog button[data-confirm=${accept ? 'accept' : 'cancel'}]').click()`,
  );
  await page.until(`!document.querySelector('dialog.confirm-dialog[open]')`);
  return question;
}
const confirmOpen = () =>
  page.eval<boolean>(`!!document.querySelector('dialog.confirm-dialog[open]')`);

async function confirmationFlow(): Promise<void> {
  await login('secretaria@example.com');
  const changeTo = async (accept: boolean) => {
    await page.goto(`${app}/admin/players/6`);
    await page.until(`document.querySelector('[role=tab]')`);
    await page.eval(
      `[...document.querySelectorAll('[role=tab]')].find((b) => /estatus/i.test(b.textContent)).click()`,
    );
    await page.until(`document.querySelector('select[name=status]')`);
    await page.eval(`(() => {
      const s = document.querySelector('select[name=status]'); s.value = 'BAJA_TEMPORAL'; s.dispatchEvent(new Event('change', { bubbles: true }));
      const r = document.querySelector('input[name=statusReason]'); r.value = 'Viaje familiar'; r.dispatchEvent(new Event('input', { bubbles: true }));
      [...document.querySelectorAll('button[type=submit]')].find((b) => b.textContent.includes('Cambiar estatus')).click();
    })()`);
    const asked = await answerConfirm(accept);
    await new Promise((r) => setTimeout(r, 800));
    return [asked];
  };
  const asked = await changeTo(false);
  assert.match(asked.join(), /¿Cambiar el estatus de Sofía/, '1) asks for confirmation');
  assert.deepEqual(page.dialogs(true), [], 'in the app, never window.confirm()');
  assert.equal(
    (await t.db.query('SELECT estatus FROM jugadores WHERE id = 6'))[0].estatus,
    'ACTIVO',
    'dismissed: unchanged',
  );
  await changeTo(true);
  await page.until(`document.querySelector('[role=status], .alert')`);
  assert.equal(
    (await t.db.query('SELECT estatus FROM jugadores WHERE id = 6'))[0].estatus,
    'BAJA_TEMPORAL',
  );
  assert.equal(
    await t.count(
      "SELECT COUNT(*) AS n FROM historial_estatus WHERE jugador_id = 6 AND motivo = 'Viaje familiar'",
    ),
    1,
  );
  assert.deepEqual(page.errors(), []);
}

test('persistence: a player created and edited in the UI survives a page reload and an API restart', async () => {
  await login('secretaria@example.com');
  const fill = (fields: Record<string, string>) =>
    page.eval(`(() => {
      const f = ${JSON.stringify(fields)};
      for (const [name, value] of Object.entries(f)) {
        const i = document.querySelector('[formcontrolname=' + name + ']');
        i.value = value;
        i.dispatchEvent(new Event(i.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
      }
      document.querySelector('form button[type=submit]').click();
    })()`);
  await page.goto(`${app}/admin/players/new`);
  await page.until(`document.querySelector('[formcontrolname=firstName]')`);
  await fill({ firstName: 'Persiste', lastName1: 'Recarga', birthDate: '2016-08-08' });
  await page.until(`/^\\/admin\\/players\\/\\d+$/.test(location.pathname)`);
  const id = Number((await page.eval<string>('location.pathname')).split('/').pop());
  const stored = async () =>
    (await t.db.query('SELECT nombre, telefono FROM jugadores WHERE id = ?', [id]))[0];
  assert.deepEqual(
    { ...(await stored()) },
    { nombre: 'Persiste', telefono: null },
    '1) created in MariaDB',
  );

  await page.goto(`${app}/admin/players/${id}`);
  await page.until(settled);
  assert.match(
    await page.eval<string>(`document.querySelector('main').innerText`),
    /Persiste Recarga/,
    '2) after a reload',
  );

  await page.goto(`${app}/admin/players/${id}/edit`);
  await page.until(
    `document.querySelector('[formcontrolname=phone]')?.value !== undefined && document.querySelector('[formcontrolname=firstName]').value === 'Persiste'`,
  );
  await fill({ phone: '5512345678' });
  await page.until(`location.pathname === '/admin/players/${id}'`);
  assert.equal((await stored()).telefono, '5512345678', '3) the edit is stored');

  // 4) A new API process: its own pool and an empty memory, same MariaDB. The session cookie is still valid.
  const pool = createPool({ ...process.env, DB_NAME: t.name });
  const restarted = createApp(pool, { secureCookie: false }).listen(0, '127.0.0.1');
  await new Promise((resolve) => restarted.once('listening', resolve));
  const previous = apiBase;
  apiBase = `http://127.0.0.1:${(restarted.address() as AddressInfo).port}`;
  try {
    await page.goto(`${app}/admin/players/${id}`);
    await page.until(settled);
    const text = await page.eval<string>(`document.querySelector('main').innerText`);
    assert.match(text, /Persiste Recarga/);
    assert.match(text, /5512345678/);
  } finally {
    apiBase = previous;
    restarted.close();
    await pool.end();
  }
  assert.deepEqual(page.errors(), []);
});

test('user menu: its button opens it, Escape closes it back on its button, an outside click closes it', async () => {
  await login('admin@example.com');
  const open = () => page.eval<boolean>(`document.querySelector('.user-menu').open`);
  // Escape as a DOM keydown event: this harness (e2e/browser.ts) has no real key presses.
  const escape = `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`;
  for (const width of [1280, 375]) {
    await page.size(width, 900);
    await page.goto(`${app}/`);
    await page.until(landed);
    await page.eval(`document.querySelector('.user-menu summary').click()`);
    await page.until(`document.querySelector('.user-menu').open`);
    assert.deepEqual(
      await page.eval<string[]>(
        `[...document.querySelectorAll('.user-menu .menu a, .user-menu .menu button')].filter((e) => e.offsetParent).map((e) => e.textContent.trim())`,
      ),
      ['Cambiar contraseña', 'Salir'],
    );
    if (SHOTS) writeFileSync(join(SHOTS, `user_menu_${width}.png`), await page.screenshot());
    await page.eval(`document.querySelector('.user-menu .menu a').focus()`);
    await page.eval(escape);
    assert.equal(await open(), false, `@${width}: Escape closes it`);
    assert.equal(
      await page.eval<boolean>(
        `document.activeElement === document.querySelector('.user-menu summary')`,
      ),
      true,
      'focus back on the button',
    );
    await page.eval(`document.querySelector('.user-menu summary').click()`);
    await page.until(`document.querySelector('.user-menu').open`);
    await page.eval(`document.querySelector('main h1').click()`);
    assert.equal(await open(), false, `@${width}: an outside click closes it`);
  }
  assert.deepEqual(page.errors(), []);
});

test('Tablero: six indicators in full rows (3 × 2 desktop, 2 × 3 tablet/phone), charts with text, quick tasks, a large amount fits, phone menu closes on Escape', async () => {
  await login('admin@example.com');
  for (const [width, perRow] of [
    [1280, 3],
    [768, 2],
    [375, 2],
  ] as const) {
    await page.size(width, 2600); // tall: the screenshot shows the whole Tablero
    await page.goto(`${app}/`); // the old Inicio leads to the Tablero
    await page.until(`location.pathname === '/admin/dashboard'`);
    await page.until(
      `document.querySelectorAll('.kpis.six .kpi').length === 6 && document.querySelector('.bars li')`,
    );
    if (SHOTS) writeFileSync(join(SHOTS, `tablero_full_${width}.png`), await page.screenshot());
    const rows = await page.eval<number[]>(
      `Object.values([...document.querySelectorAll('.kpis.six .kpi')].reduce((r, k) => ((r[k.offsetTop] = (r[k.offsetTop] ?? 0) + 1), r), {}))`,
    );
    assert.deepEqual(rows, Array(6 / perRow).fill(perRow), `@${width}: rows of ${perRow}`);
    assert.equal(
      await page.eval<number>('document.documentElement.scrollWidth - window.innerWidth'),
      0,
      `@${width}: no horizontal scroll`,
    );
    // Charts: an accessible donut and lists of bars whose figures are text; nothing of «Otros módulos» left.
    assert.match(
      await page.eval<string>(`document.querySelector('.donut svg').getAttribute('aria-label')`),
      /\d+ jugadores: Activo \d+/,
    );
    assert.ok(
      (await page.eval<number>(`document.querySelectorAll('ul.bars[aria-label]').length`)) >= 2,
      'collection and occupancy bars',
    );
    // Income follows the real clock here: bars, or the explicit «no payments» message — never a blank.
    await page.until(
      `(() => { const s = document.querySelector('#income-title').closest('section'); return s.querySelector('ul.bars') || /No hay pagos registrados/.test(s.textContent); })()`,
    );
    assert.equal(await page.eval<number>(`document.querySelectorAll('.module-row').length`), 0);
    assert.equal(
      await page.eval<number>(`document.querySelectorAll('.cards.quick .card').length`),
      7,
    );
    // The period runs from the 1st of the month to today (real clock): on the 1st it is one day, «el 1 de … de …».
    assert.match(
      await page.eval<string>(`document.querySelector('.kpis.six').innerText`),
      /(del \d+ (de \w+ )?al|el) \d+ de \w+ de \d{4}/,
    );
    // Display-only probe (no data changes): the widest amount the school could plausibly reach still fits.
    const clipped = await page.eval<number>(`(() => {
      const s = document.querySelector('.kpis.six .kpi strong');
      s.textContent = '$9,999,999.99';
      return s.scrollWidth - s.clientWidth;
    })()`);
    assert.ok(clipped <= 0, `@${width}: amount clipped by ${clipped}px`);
  }
  await page.size(375, 900);
  // Phone: «Menú» opens the menu, Escape inside it closes it and focus returns to «Menú» (DOM event, as in the user
  // menu test).
  await page.goto(`${app}/`);
  await page.until(landed);
  await page.eval(`document.querySelector('.menu-toggle').click()`);
  await page.until(`document.querySelector('#nav-links a')?.offsetParent`);
  await page.eval(
    `document.querySelector('#nav-links a').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
  );
  await page.until(`!document.querySelector('#nav-links a').offsetParent`);
  assert.equal(
    await page.eval<boolean>(`document.activeElement === document.querySelector('.menu-toggle')`),
    true,
  );
  if (SHOTS) writeFileSync(join(SHOTS, 'tablero_menu_closed_375.png'), await page.screenshot());
  assert.deepEqual(page.errors(), []);
});

test('side menu: compact mode on desktop (remembered) and tablet, tooltips, collapsible areas, accessible phone panel', async () => {
  await login('admin@example.com');
  const width = (sel: string) =>
    page.eval<number>(`Math.round(document.querySelector('${sel}').getBoundingClientRect().width)`);
  const visibleLinks = () =>
    page.eval<number>(
      `[...document.querySelectorAll('#nav-links a')].filter((a) => a.offsetParent).length`,
    );

  // Desktop: expanded by default; the header hamburger makes it compact and the choice survives a reload (D3).
  await page.size(1280, 900);
  await page.eval(`localStorage.removeItem('charales.nav.rail')`);
  await page.goto(`${app}/sports/categories`);
  await page.until(settled);
  // 248 px: the expanded column of .layout since the sidebar redesign of 234a979 (src/styles.css); compact is 4.5rem.
  assert.equal(await width('.sidenav'), 248);
  assert.equal(
    await page.eval<string>(
      `document.querySelector('.nav-group.current .nav-section').getAttribute('aria-expanded')`,
    ),
    'true',
    'the active page’s area is open',
  );
  await page.eval(`document.querySelector('.rail-toggle').click()`);
  await page.until(`document.querySelector('.layout.rail')`);
  assert.equal(await width('.sidenav'), 72);
  assert.equal(await visibleLinks(), 0, 'compact: the areas are buttons, no loose link');
  // Tooltip on keyboard focus too, and every area button keeps its accessible name.
  await page.focusEmulation();
  await page.eval(`document.querySelector('.nav-group.current .nav-section').focus()`);
  assert.match(
    await page.eval<string>(
      `getComputedStyle(document.querySelector('.nav-group.current .nav-section'), '::after').content`,
    ),
    /Gestión deportiva/,
  );
  await page.focusEmulation(false);
  assert.deepEqual(
    await page.eval<string[]>(
      `[...document.querySelectorAll('.nav-section')].filter((b) => !b.innerText.trim() && !b.textContent.trim()).map((b) => b.outerHTML)`,
    ),
    [],
  );
  if (SHOTS) writeFileSync(join(SHOTS, 'nav_rail_1280.png'), await page.screenshot());
  await page.goto(`${app}/sports/categories`);
  await page.until(settled);
  assert.equal(await width('.sidenav'), 72, 'desktop remembers the compact menu');
  // An area button expands the menu, opens that area and focuses its first link (D2).
  await page.eval(
    `[...document.querySelectorAll('.nav-section')].find((b) => b.textContent.includes('Cobranza')).click()`,
  );
  await page.until(`!document.querySelector('.layout.rail')`);
  assert.equal(
    await page.eval<string>(`document.activeElement.getAttribute('href')`),
    '/admin/billing/concepts',
  );
  await page.eval(`localStorage.removeItem('charales.nav.rail')`);

  // Tablet: always starts compact.
  await page.size(768, 900);
  await page.goto(`${app}/`);
  await page.until(landed);
  assert.equal(await width('.sidenav'), 72);
  if (SHOTS) writeFileSync(join(SHOTS, 'nav_rail_768.png'), await page.screenshot());

  // Phone: hamburger → panel with focus on «Cerrar menú» and the page inert; backdrop, Escape and a link close it.
  await page.size(375, 900);
  await page.goto(`${app}/`);
  await page.until(landed);
  const isOpen = () =>
    page.eval<boolean>(`document.querySelector('.sidenav').classList.contains('open')`);
  const openPanel = async () => {
    await page.eval(`document.querySelector('.menu-toggle').click()`);
    await page.until(`document.activeElement === document.querySelector('.drawer-close')`);
  };
  await openPanel();
  assert.equal(await page.eval<boolean>(`document.querySelector('main').inert`), true);
  assert.equal(await page.eval<boolean>(`document.querySelector('.topbar').inert`), true);
  if (SHOTS) {
    await new Promise((resolve) => setTimeout(resolve, 300)); // after the 0.2 s slide-in
    writeFileSync(join(SHOTS, 'nav_panel_375.png'), await page.screenshot());
  }
  await page.eval(`document.querySelector('.nav-backdrop').click()`);
  assert.equal(await isOpen(), false, 'backdrop closes it');
  assert.equal(
    await page.eval<boolean>(`document.activeElement === document.querySelector('.menu-toggle')`),
    true,
  );
  assert.equal(await page.eval<boolean>(`document.querySelector('main').inert`), false);
  await openPanel();
  await page.eval(
    `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
  );
  assert.equal(await isOpen(), false, 'Escape closes it');
  await openPanel();
  await page.eval(
    `[...document.querySelectorAll('.nav-section')].find((b) => b.textContent.includes('Personas')).click()`,
  );
  assert.equal(await isOpen(), true, 'an area button keeps it open');
  await page.eval(`document.querySelector('#nav-links a[href="/admin/players"]').click()`);
  await page.until(`location.pathname === '/admin/players'`);
  assert.equal(await isOpen(), false, 'choosing a page closes it');
  assert.deepEqual(page.errors(), []);
});

test('HU-045 through the UI: a partial payment of $100 to an overdue charge is stored, applied and gets its receipt', async () => {
  // Its own Chrome, like HU-010: confirm() in a long-lived headless tab may be dismissed before it is answered.
  const shared = page;
  page = await openBrowser();
  try {
    await partialPaymentFlow();
  } finally {
    await page.close();
    page = shared;
  }
});

test('HU-045 through the UI: a transfer needs its reference — refused next to the field, then stored in MariaDB and shown on the receipt', async () => {
  const shared = page;
  page = await openBrowser();
  try {
    await transferReferenceFlow();
  } finally {
    await page.close();
    page = shared;
  }
});

async function transferReferenceFlow(): Promise<void> {
  await login('secretaria@example.com');
  await page.goto(`${app}/admin/billing/payments/new`);
  await page.until(`document.querySelector('select[name=player] option:nth-child(2)')`);
  await page.eval(`(() => {
    const s = document.querySelector('select[name=player]');
    s.selectedIndex = [...s.options].findIndex((o) => o.text.includes('Lucía Hernández'));
    s.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const overdue = `[...document.querySelectorAll('label.check')].find((l) => l.textContent.includes('Mensualidad') && l.textContent.includes('Vencido'))`;
  await page.until(overdue);
  const before = await t.count('SELECT COUNT(*) AS n FROM pagos WHERE jugador_id = 2');
  page.dialogs(true);
  await page.eval(`(() => {
    ${overdue}.querySelector('input').click();
    const a = document.querySelector('input[name=amount]'); a.value = '50'; a.dispatchEvent(new Event('input', { bubbles: true }));
    const m = document.querySelector('select[name=method]'); m.value = 'TRANSFERENCIA'; m.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await page.until(`document.querySelector('input[name=reference]')`);
  // blank reference: refused next to its field, no confirmation asked, nothing written
  await page.eval(`(() => {
    const r = document.querySelector('input[name=reference]'); r.value = '   '; r.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('form button[type=submit]').click();
  })()`);
  await page.until(
    `document.querySelector('#reference-error')?.textContent.includes('Falta la referencia del comprobante')`,
  );
  assert.equal(
    await page.eval<string | null>(
      `document.querySelector('input[name=reference]').getAttribute('aria-invalid')`,
    ),
    'true',
  );
  assert.equal(await confirmOpen(), false, 'no confirmation before the form is valid');
  assert.equal(await t.count('SELECT COUNT(*) AS n FROM pagos WHERE jugador_id = 2'), before);
  // with a reference: stored trimmed
  await page.eval(`(() => {
    const r = document.querySelector('input[name=reference]'); r.value = '  SPEI-E2E-1  '; r.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('form button[type=submit]').click();
  })()`);
  assert.match(await answerConfirm(true), /¿Registrar el pago por \$50\?/);
  await page.until(`document.querySelector('.alert.ok')?.textContent.includes('folio')`, 8000);
  const folio = (await page.eval<string>(`document.querySelector('.alert.ok').textContent`)).match(
    /folio (\S+)\./,
  )![1]!;
  const [paid] = await t.db.query(
    'SELECT id, forma_pago, referencia, importe FROM pagos WHERE folio = ?',
    [folio],
  );
  assert.deepEqual(
    { method: paid.forma_pago, reference: paid.referencia, amount: Number(paid.importe) },
    { method: 'TRANSFERENCIA', reference: 'SPEI-E2E-1', amount: 50 },
  );
  await page.goto(`${app}/admin/billing/receipts/${paid.id}`);
  await page.until(`document.querySelector('main dl')?.textContent.includes('SPEI-E2E-1')`);
  assert.deepEqual(page.errors(), []);
}

async function partialPaymentFlow(): Promise<void> {
  await login('secretaria@example.com');
  await page.goto(`${app}/admin/billing/payments/new`);
  await page.until(`document.querySelector('select[name=player] option:nth-child(2)')`);
  // By the option's text, not a fixed id: Lucía's «Mensualidad» of 2026-09 is overdue (due 2026-09-10).
  await page.eval(`(() => {
    const s = document.querySelector('select[name=player]');
    s.selectedIndex = [...s.options].findIndex((o) => o.text.includes('Lucía Hernández'));
    s.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const overdue = `[...document.querySelectorAll('label.check')].find((l) => l.textContent.includes('Mensualidad') && l.textContent.includes('Vencido'))`;
  await page.until(overdue);
  const before = await t.count('SELECT COUNT(*) AS n FROM pagos WHERE jugador_id = 2');
  page.dialogs(true);
  await page.eval(`(() => {
    ${overdue}.querySelector('input').click();
    const a = document.querySelector('input[name=amount]'); a.value = '100'; a.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await page.until(`document.querySelector('dl.summary')?.textContent.includes('$100.00')`);
  await page.eval(`document.querySelector('form button[type=submit]').click()`);
  assert.match(await answerConfirm(true), /¿Registrar el pago por \$100\?/);
  await page.until(`document.querySelector('.alert.ok')?.textContent.includes('folio')`, 8000);
  assert.deepEqual(page.dialogs(true), [], 'in the app, never window.confirm()');

  const folio = (await page.eval<string>(`document.querySelector('.alert.ok').textContent`)).match(
    /folio (\S+)\./,
  )![1]!;
  const [paid] = await t.db.query(
    'SELECT id, importe, estado FROM pagos WHERE jugador_id = 2 AND folio = ?',
    [folio],
  );
  assert.equal(await t.count('SELECT COUNT(*) AS n FROM pagos WHERE jugador_id = 2'), before + 1);
  assert.equal(Number(paid.importe), 100);
  assert.equal(paid.estado, 'APLICADO');
  assert.deepEqual(
    (
      await t.db.query('SELECT cargo_id, importe_aplicado FROM pago_aplicacion WHERE pago_id = ?', [
        paid.id,
      ])
    ).map((r: { cargo_id: unknown; importe_aplicado: string }) => [
      Number(r.cargo_id),
      Number(r.importe_aplicado),
    ]),
    [[2, 100]],
  );
  assert.equal(
    await page.eval<string>(
      `[...document.querySelectorAll('main a')].find((a) => a.textContent.includes('imprimir recibo')).getAttribute('href')`,
    ),
    `/admin/billing/receipts/${paid.id}`,
  );

  await page.goto(`${app}/admin/billing/receipts`);
  await page.until(`document.querySelector('tbody tr')`);
  assert.equal(
    await page.eval<boolean>(
      `[...document.querySelectorAll('tbody tr')].some((r) => r.textContent.includes(${JSON.stringify(folio)}) && r.textContent.includes('$100.00'))`,
    ),
    true,
    'the payment is listed in «Pagos y recibos»',
  );
  assert.deepEqual(page.errors(), []);
}

test('the production headers are really applied here, and the app works under its CSP', async () => {
  assert.match(PRODUCTION_HEADERS['Content-Security-Policy'] ?? '', /script-src 'self'/);
  const res = await fetch(`${app}/login`);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.match(res.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
  page.errors();
  await login('admin@example.com');
  await page.goto(`${app}/admin/players`);
  await page.until(settled);
  assert.deepEqual(page.errors(), []);
});

test('lists on a phone: the table scrolls inside its frame with a scroll hint, the pager does not repeat the total', async () => {
  await login('admin@example.com');
  await page.size(375, 812);
  await page.goto(`${app}/admin/players`);
  await page.until(`document.querySelector('main .table-wrap tbody tr')`);
  const state = await page.eval<{
    page: number;
    table: number;
    layers: string;
    pager: string;
  }>(`(() => {
    const w = document.querySelector('main .table-wrap');
    return { page: document.documentElement.scrollWidth - innerWidth, table: w.scrollWidth - w.clientWidth,
      layers: getComputedStyle(w).backgroundAttachment, pager: document.querySelector('.pager span').textContent.trim() };
  })()`);
  assert.equal(state.page, 0, 'no horizontal scroll of the page');
  assert.ok(state.table > 0, 'the table has columns to the right');
  // The hint: covers that move with the content (local) over shadows fixed at the edges (scroll).
  assert.match(state.layers, /local, local, scroll, scroll/);
  assert.match(state.pager, /^Página \d+ de \d+$/);
  await page.size(1280, 900);
});

test('touch screens: every control, table action and menu entry of a list page is at least 44 × 44 px', async () => {
  await login('admin@example.com');
  await page.touch(true);
  try {
    await page.size(375, 812);
    for (const path of ['/admin/players', '/admin/coaches', '/admin/billing/receipts']) {
      await page.goto(`${app}${path}`);
      await page.until(`document.querySelector('main tbody tr')`);
      const small = await page.eval<string[]>(`(() => {
        const vis = (e) => e.offsetParent !== null && e.getBoundingClientRect().width > 0;
        const sel = 'main button, main td a, main summary, main select, main input:not([type=hidden]), main label.check, .topbar button, .topbar summary';
        return [...document.querySelectorAll(sel)].filter(vis).filter((e) => !(e.matches('button.link') && !e.closest('td')))
          .filter((e) => { const r = e.getBoundingClientRect(); return r.width < 44 || r.height < 44; })
          .map((e) => (e.textContent || e.getAttribute('aria-label') || e.tagName).trim().slice(0, 30));
      })()`);
      assert.deepEqual(small, [], `${path}: menores de 44 px`);
      assert.equal(
        await page.eval<number>(`document.documentElement.scrollWidth - innerWidth`),
        0,
        `${path}: sin scroll horizontal`,
      );
    }
  } finally {
    await page.touch(false);
    await page.size(1280, 900);
  }
});

test('in-app confirmation of a destructive action: Volver and Escape change nothing, a double click acts once, focus returns', async () => {
  // Its own Chrome, like HU-010: in the long-lived tab shared by the whole suite, a real Escape key press stopped
  // reaching the page after the tests before it (it passes alone and next to any one of them).
  const shared = page;
  page = await openBrowser();
  try {
    await destructiveConfirmationFlow();
  } finally {
    await page.close();
    page = shared;
  }
});

async function destructiveConfirmationFlow(): Promise<void> {
  await login('admin@example.com');
  page.dialogs(true);
  const active = async () =>
    Number(
      (
        await t.db.query(
          "SELECT activo FROM entrenadores WHERE nombre = 'Carlos' AND apellido_paterno = 'Pérez'",
        )
      )[0].activo,
    );
  const audits = () =>
    t.count(
      "SELECT COUNT(*) AS n FROM auditoria WHERE modulo = 'entrenadores' AND descripcion = 'Baja'",
    );
  const before = await audits();
  const open = async () => {
    await page.goto(`${app}/admin/coaches`);
    await page.until(
      `[...document.querySelectorAll('main tr')].some((r) => r.textContent.includes('Carlos Pérez'))`,
    );
    await page.eval(`(() => {
      const row = [...document.querySelectorAll('main tr')].find((r) => r.textContent.includes('Carlos Pérez'));
      const b = [...row.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Dar de baja');
      b.focus(); b.click();
    })()`);
    await page.until(`document.querySelector('dialog.confirm-dialog[open]')`);
    // The dialog moves the focus into itself on the next turn: a person presses keys after that.
    await page.until(
      `document.querySelector('dialog.confirm-dialog[open]').contains(document.activeElement)`,
    );
  };
  // 1) Volver: nothing written; the focus goes back to the button that asked.
  await open();
  assert.equal(
    await page.eval<string>(`document.querySelector('dialog.confirm-dialog').getAttribute('role')`),
    'alertdialog',
  );
  assert.equal(
    await page.eval<string>(`document.activeElement.dataset.confirm`),
    'cancel',
    'destructive: the focus starts on Volver',
  );
  assert.match(await answerConfirm(false), /¿Dar de baja a .*\? Conservará su historial\./);
  await page.until(`document.activeElement?.textContent.trim() === 'Dar de baja'`);
  assert.equal(await active(), 1);
  // 2) Escape (real key press): nothing written.
  await open();
  await page.key('Escape');
  await page.until(`!document.querySelector('dialog.confirm-dialog[open]')`);
  assert.equal(await active(), 1);
  assert.equal(await audits(), before);
  // 3) A double click on «Dar de baja» in the dialog: the coach is deactivated once.
  await open();
  await page.eval(`(() => {
    const b = document.querySelector('dialog.confirm-dialog button[data-confirm=accept]'); b.click(); b.click();
  })()`);
  await page.until(`document.querySelector('[role=status], .alert.ok')`);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(await active(), 0);
  assert.equal(await audits(), before + 1, 'one write');
  assert.deepEqual(page.dialogs(true), [], 'never window.confirm()');
  assert.deepEqual(page.errors(), []);
  // Back as it was for the tests after this one (reactivating asks nothing: it is not destructive).
  await page.eval(
    `[...[...document.querySelectorAll('main tr')].find((r) => r.textContent.includes('Carlos Pérez')).querySelectorAll('button')].find((b) => b.textContent.trim() === 'Reactivar').click()`,
  );
  await page.until(`!document.querySelector('dialog.confirm-dialog[open]')`);
  for (let i = 0; i < 30 && (await active()) !== 1; i++)
    await new Promise((r) => setTimeout(r, 100));
  assert.equal(await active(), 1);
}

test('login, forgot password: the card is centred at every size (no implicit grid column from the shell main rule)', async () => {
  await logoutAll();
  for (const [w, h] of [
    [1366, 768],
    [1440, 900],
    [1920, 1080],
    [2560, 1080],
    [768, 1024],
    [375, 812],
  ] as const) {
    await page.size(w, h);
    for (const path of ['/login', '/forgot-password']) {
      await page.goto(`${app}${path}`);
      await page.until(`document.querySelector('.auth-box')`);
      const box = await page.eval<{
        l: number;
        r: number;
        t: number;
        b: number;
        w: number;
      }>(`(() => {
        const r = document.querySelector('.auth-box').getBoundingClientRect();
        return { l: r.left, r: innerWidth - r.right, t: r.top, b: innerHeight - r.bottom, w: r.width };
      })()`);
      assert.ok(
        Math.abs(box.l - box.r) <= 1,
        `${path} ${w}×${h}: izquierda ${box.l} / derecha ${box.r}`,
      );
      if (box.t > 0 && box.b > 0)
        assert.ok(
          Math.abs(box.t - box.b) <= 1,
          `${path} ${w}×${h}: arriba ${box.t} / abajo ${box.b}`,
        );
      assert.equal(
        Math.round(box.w),
        Math.min(420, w - 32),
        `${path} ${w}×${h}: ancho de la tarjeta`,
      );
    }
  }
  await page.size(1280, 900);
});

test('filter bars: labels on one line and every single-line control of the same height (text, date, select)', async () => {
  await login('admin@example.com');
  for (const path of ['/admin/billing/statement', '/admin/players']) {
    await page.goto(`${app}${path}`);
    await page.until(`document.querySelector('main .filters label')`);
    const row = await page.eval<{ labels: number[]; heights: number[] }>(`(() => {
      const labels = [...document.querySelectorAll('main .filters > label')].filter((l) => l.querySelector('input, select'));
      return { labels: labels.map((l) => Math.round(l.getBoundingClientRect().top)),
        heights: labels.map((l) => Math.round(l.querySelector('input, select').getBoundingClientRect().height)) };
    })()`);
    assert.ok(row.labels.length >= 3, path);
    assert.equal(new Set(row.labels).size, 1, `${path}: etiquetas ${row.labels}`);
    assert.equal(new Set(row.heights).size, 1, `${path}: alturas ${row.heights}`);
    const buttons = await page.eval<number[]>(
      `[...document.querySelectorAll('main .filters > button')].map((b) => Math.round(b.getBoundingClientRect().height))`,
    );
    for (const h of buttons)
      assert.equal(h, row.heights[0], `${path}: botón de la barra de ${h}px`);
  }
});

test('the production build carries no fictitious data, demo credentials or the API lab page', () => {
  // DIST is the production build of `npm run e2e` (`npm run build`): what an official installation serves.
  const files = readdirSync(DIST).filter((f) => f.endsWith('.js'));
  assert.ok(files.length > 0);
  const found = files.flatMap((f) => {
    const js = readFileSync(join(DIST, f), 'utf8');
    // Not /api/jugadores: it is a path in CharalesApi, the shared API client (its lab methods), and the API answers
    // 404 to it outside development. What must not ship is the fictitious data, the demo credentials and the lab page.
    return [/@example\.com/, /demo1234/, /Datos desde la API/, /Av\. Siempre Viva/]
      .filter((r) => r.test(js))
      .map((r) => `${f}: ${r}`);
  });
  assert.deepEqual(found, []);
});

test('brand icons: every icon and the manifest that index.html links exist in the build and are the Charales crest', async () => {
  // The static server answers index.html for a missing file: a 200 proves nothing, so the bytes are checked.
  const get = async (href: string) => {
    const res = await fetch(new URL(href, `${app}/`));
    assert.equal(res.status, 200, href);
    const body = Buffer.from(await res.arrayBuffer());
    assert.ok(
      !body.subarray(0, 15).toString().toLowerCase().startsWith('<!doctype'),
      `${href}: no existe`,
    );
    return body;
  };
  const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
  const pngSize = (b: Buffer, what: string) => {
    assert.ok(b.subarray(0, 8).equals(PNG), `${what}: no es PNG`);
    return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
  };
  const html = await (await fetch(`${app}/`)).text();
  const links = [...html.matchAll(/<link\b[^>]*>/g)]
    .map((m) => ({
      rel: /rel="([^"]+)"/.exec(m[0])![1]!,
      href: /href="([^"]+)"/.exec(m[0])![1]!,
      sizes: /sizes="([^"]+)"/.exec(m[0])?.[1],
    }))
    .filter((l) => /^(icon|apple-touch-icon|manifest)$/.test(l.rel));
  assert.deepEqual(
    links.map((l) => l.rel),
    ['icon', 'icon', 'apple-touch-icon', 'manifest'],
  );
  for (const link of links) {
    const body = await get(link.href);
    if (link.href.startsWith('favicon.ico')) {
      // Not Angular's favicon (the one the initial commit shipped), but 16, 32 and 48 px PNG images.
      assert.notEqual(
        createHash('sha256').update(body).digest('hex'),
        'f9102be80297c0529207607be5277b4f90bca89d65988fa1771b91c7894e815f',
      );
      assert.deepEqual([body.readUInt16LE(2), body.readUInt16LE(4)], [1, 3]);
      const sizes = [0, 1, 2].map((i) => {
        const [size, offset] = [body.readUInt32LE(14 + 16 * i), body.readUInt32LE(18 + 16 * i)];
        return pngSize(body.subarray(offset, offset + size), `favicon.ico[${i}]`);
      });
      assert.equal(sizes.join(' '), link.sizes);
    } else if (link.rel === 'manifest') {
      const manifest = JSON.parse(body.toString()) as {
        name: string;
        short_name: string;
        start_url: string;
        icons: { src: string; sizes: string; type: string }[];
      };
      assert.equal(manifest.short_name, 'Charales');
      assert.equal(manifest.start_url, '/');
      assert.deepEqual(
        manifest.icons.map((i) => i.sizes),
        ['192x192', '512x512'],
      );
      for (const icon of manifest.icons) {
        assert.equal(icon.type, 'image/png');
        assert.equal(pngSize(await get(icon.src), icon.src), icon.sizes);
      }
    } else assert.equal(pngSize(body, link.href), link.sizes);
  }
});

test('HU-005 through the UI: forgot password, the link in the e-mail, a new password, the old one no longer works', async () => {
  const email = 'secretaria@example.com';
  const [{ password_hash: original }] = await t.db.query(
    'SELECT password_hash FROM usuarios WHERE email = ?',
    [email],
  );
  try {
    await logoutAll();
    await page.goto(`${app}/forgot-password`);
    await page.until(`document.querySelector('input[type=email]')`);
    const sent = t.mail.length;
    await page.eval(`(() => {
      const i = document.querySelector('input[type=email]');
      i.value = ${JSON.stringify(email)};
      i.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('button[type=submit]').click();
    })()`);
    await page.until(`document.querySelector('main, app-root')?.innerText.length > 0`);
    for (let i = 0; i < 50 && t.mail.length === sent; i++)
      await new Promise((r) => setTimeout(r, 100));
    const message = t.mail.at(-1)!;
    assert.equal(message.to, email);
    const token = /token=([\w-]+)/.exec(message.text)![1]!;
    await page.goto(`${app}/reset-password?token=${token}`);
    await page.until(`document.querySelectorAll('input[type=password]').length === 2`);
    await page.eval(`(() => {
      for (const i of document.querySelectorAll('input[type=password]')) {
        i.value = 'Recuperada-2847';
        i.dispatchEvent(new Event('input', { bubbles: true }));
      }
      document.querySelector('button[type=submit]').click();
    })()`);
    const tryLogin = (password: string) =>
      fetch(`${t.base}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      }).then((r) => r.status);
    for (let i = 0; i < 50; i++) {
      const [row] = await t.db.query('SELECT password_hash FROM usuarios WHERE email = ?', [email]);
      if (row.password_hash !== original) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(await tryLogin('Recuperada-2847'), 200);
    assert.equal(await tryLogin('demo1234'), 401);
  } finally {
    await t.db.query('UPDATE usuarios SET password_hash = ? WHERE email = ?', [original, email]);
    await t.db.query('DELETE FROM limite_acceso');
  }
});

test('stored markup is shown as text: a notice with a script runs nothing, in a real browser', async () => {
  const admin = await t.login('admin@example.com');
  const payload = `<img src=x onerror="window.__xss=1"><script>window.__xss=1</script>`;
  await t.ok(
    t.call(admin, 'NoticeService', 'save', {
      title: payload,
      message: payload,
      startsAt: '2020-01-01T00:00:00',
      endsAt: '2099-12-31T23:59:59',
      published: true,
      categoryIds: [],
      tutorIds: [],
      coachIds: [],
    }),
  );
  await login('admin@example.com');
  await page.goto(`${app}/admin/notices`);
  await page.until(settled);
  await page.until(`document.querySelector('main').innerText.includes('onerror')`);
  assert.equal(
    await page.eval<boolean>(`document.querySelector('main img[src="x"]') !== null`),
    false,
  );
  assert.equal(await page.eval<unknown>(`window.__xss ?? null`), null);
});

test('the login form tells the limit without saying whether the account exists', async () => {
  await t.db.query('DELETE FROM limite_acceso');
  await logoutAll();
  await page.size(1280, 900);
  await page.goto(`${app}/login`);
  await page.until(`document.querySelector('input[type=email]')`);
  // Waits for each answer (scrypt can take longer than a fixed pause on a busy machine), then for the render.
  const logins = `performance.getEntriesByType('resource').filter((e) => e.name.endsWith('/auth/login')).length`;
  const attempt = async () => {
    const before = await page.eval<number>(logins);
    await page.eval(`(() => {
      const set = (sel, v) => { const i = document.querySelector(sel); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); };
      set('input[type=email]', 'nadie.aqui@example.com');
      set('input[type=password]', 'incorrecta-1');
      document.querySelector('button[type=submit]').click();
    })()`);
    await page.until(`${logins} > ${before}`, 10_000);
    await new Promise((r) => setTimeout(r, 150));
    return page.eval<string>(`document.querySelector('form').innerText`);
  };
  let text = '';
  for (let i = 0; i < 6; i++) text = await attempt();
  assert.match(text, /Demasiados intentos/);
  assert.doesNotMatch(text, /nadie\.aqui|no existe/);
  await t.db.query('DELETE FROM limite_acceso');
});
