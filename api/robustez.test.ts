/**
 * Auditoría de robustez, fase 2 (docs/auditoria-robustez/09-correcciones.md): las repeticiones que duplicaban datos o
 * pisaban cambios ajenos (ROB-003 a ROB-006), contra la API real sobre una base temporal. Cada caso comprueba el
 * resultado en MariaDB, y también que lo legítimo (otra referencia, otro jugador, otro día…) sigue permitido.
 * Repeticiones = lo que llega al servidor cuando se pierde una respuesta y el usuario reintenta (ROB-002), o cuando
 * dos personas capturan lo mismo: las peticiones simultáneas se serializan por el candado de dominio (api/rpc.ts).
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { openTestDb, type TestDb } from './test-db.ts';

let t: TestDb;
let admin = '';
let secretaria = '';
before(async () => {
  t = await openTestDb('ef_rob');
  admin = await t.login('admin@example.com');
  secretaria = await t.login('secretaria@example.com');
});
after(() => t?.close());

const statuses = async (requests: Promise<Response>[]) => {
  const out: Record<number, number> = {};
  const errors = new Set<string>();
  for (const r of await Promise.all(requests)) {
    out[r.status] = (out[r.status] ?? 0) + 1;
    const body = (await r.json()) as { error?: string };
    if (body.error) errors.add(body.error);
  }
  return { out, errors: [...errors] };
};
/** A charge of $1,000 for player 5 (demo seed), to pay or discount in each case. */
const newCharge = async (reference: string) =>
  (
    await t.ok<{ id: number }>(
      t.call(admin, 'BillingService', 'createCharge', {
        playerId: 5,
        conceptId: 3,
        amountCents: 100000,
        dueDate: '2026-12-15',
        reference,
      }),
    )
  ).id;
const payment = (
  chargeId: number,
  reference: string | null,
  method = 'TRANSFERENCIA',
  playerId = 5,
) => ({
  playerId,
  tutorId: null,
  amountCents: 20000,
  method,
  reference,
  chargeIds: [chargeId],
});

// ------------------------------------------------------------------------------------------------ ROB-003 pagos

test('ROB-003: the same transfer reference for the same player is registered once, also with 10 requests at once', async () => {
  const charge = await newCharge('ROB003-A');
  const pay = () =>
    t.call(admin, 'BillingService', 'registerPayment', payment(charge, 'TRF-778899'));
  const first = await t.ok<{ folio: string }>(pay());
  const again = await statuses(Array.from({ length: 10 }, pay));
  assert.deepEqual(again.out, { 400: 10 });
  assert.deepEqual(again.errors, [
    `Ya está registrado el pago ${first.folio} con esa referencia para Emiliano Díaz.`,
  ]);
  assert.equal(await t.count("SELECT COUNT(*) n FROM pagos WHERE referencia = 'TRF-778899'"), 1);
  assert.equal(
    await t.count(
      'SELECT COALESCE(SUM(importe_aplicado), 0) * 100 n FROM pago_aplicacion WHERE cargo_id = ?',
      [charge],
    ),
    20000,
  );
  // Case and surrounding spaces don't make it another voucher.
  await t.refused(
    () => t.call(admin, 'BillingService', 'registerPayment', payment(charge, '  trf-778899 ')),
    400,
    /Ya está registrado el pago/,
  );
});

test('ROB-003: legitimate payments still pass — other reference, other method, cash, a sibling, or after cancelling', async () => {
  const charge = await newCharge('ROB003-B');
  await t.ok(t.call(admin, 'BillingService', 'registerPayment', payment(charge, 'TRF-1001')));
  await t.ok(t.call(admin, 'BillingService', 'registerPayment', payment(charge, 'TRF-1002')));
  // Same number on a card voucher: another method, another document.
  await t.ok(
    t.call(admin, 'BillingService', 'registerPayment', payment(charge, 'TRF-1001', 'TARJETA')),
  );
  // Cash with the same note: references are optional there and not vouchers.
  await t.ok(
    t.call(admin, 'BillingService', 'registerPayment', payment(charge, 'TRF-1001', 'EFECTIVO')),
  );
  // One family transfer for two siblings: same reference, another player.
  const [sibling] = await t.db.query(
    "SELECT id FROM jugadores WHERE id <> 5 AND estatus = 'ACTIVO' ORDER BY id LIMIT 1",
  );
  const siblingCharge = (
    await t.ok<{ id: number }>(
      t.call(admin, 'BillingService', 'createCharge', {
        playerId: Number(sibling.id),
        conceptId: 3,
        amountCents: 50000,
        dueDate: '2026-12-15',
        reference: 'ROB003-HERMANO',
      }),
    )
  ).id;
  await t.ok(
    t.call(
      admin,
      'BillingService',
      'registerPayment',
      payment(siblingCharge, 'TRF-1001', 'TRANSFERENCIA', Number(sibling.id)),
    ),
  );
  // A cancelled payment frees its reference (captured with a mistake, then registered again).
  const wrong = await t.ok<{ id: number }>(
    t.call(admin, 'BillingService', 'registerPayment', payment(charge, 'TRF-2002')),
  );
  await t.ok(t.call(admin, 'BillingService', 'cancelPayment', wrong.id, 'Importe capturado mal'));
  await t.ok(t.call(admin, 'BillingService', 'registerPayment', payment(charge, 'TRF-2002')));
  assert.equal(
    await t.count(
      "SELECT COUNT(*) n FROM pagos WHERE referencia = 'TRF-2002' AND estado = 'APLICADO'",
    ),
    1,
  );
});

// ------------------------------------------------------------------------------------------------ ROB-004 cargos

test('ROB-004: a manual charge with the same concept and reference for the same player is created once', async () => {
  const draft = {
    playerId: 5,
    conceptId: 3,
    amountCents: 35000,
    dueDate: '2026-12-15',
    reference: 'Torneo invierno',
  };
  await t.ok(t.call(admin, 'BillingService', 'createCharge', draft));
  const again = await statuses(
    Array.from({ length: 5 }, () => t.call(admin, 'BillingService', 'createCharge', draft)),
  );
  assert.deepEqual(again.out, { 400: 5 });
  assert.deepEqual(again.errors, [
    'Ya existe un cargo de ese concepto con esa referencia para el jugador.',
  ]);
  assert.equal(
    await t.count("SELECT COUNT(*) n FROM cargos WHERE referencia = 'Torneo invierno'"),
    1,
  );
});

test('ROB-004: charges that may legitimately repeat still pass — no reference, other concept or player, or the old one cancelled', async () => {
  const noRef = { playerId: 5, conceptId: 3, amountCents: 12000, dueDate: null, reference: null };
  await t.ok(t.call(admin, 'BillingService', 'createCharge', noRef));
  await t.ok(t.call(admin, 'BillingService', 'createCharge', noRef));
  await t.ok(
    t.call(admin, 'BillingService', 'createCharge', {
      ...noRef,
      conceptId: 2,
      reference: 'Torneo invierno',
    }),
  );
  await t.ok(
    t.call(admin, 'BillingService', 'createCharge', {
      ...noRef,
      playerId: 1,
      reference: 'Torneo invierno',
    }),
  );
  const old = await newCharge('ROB004-REEMPLAZO');
  await t.ok(t.call(admin, 'BillingService', 'cancelCharge', old, 'Monto equivocado'));
  await newCharge('ROB004-REEMPLAZO');
  assert.equal(
    await t.count(
      "SELECT COUNT(*) n FROM cargos WHERE referencia = 'ROB004-REEMPLAZO' AND estado <> 'CANCELADO'",
    ),
    1,
  );
});

test('ROB-004: the same discount (type, amount, reason) on one charge is applied once; a different one still passes', async () => {
  const charge = await newCharge('ROB004-DESC');
  const discount = {
    chargeId: charge,
    type: 'BECA',
    reason: 'Beca deportiva',
    adjustmentCents: 25000,
  };
  await t.ok(t.call(admin, 'BillingService', 'addDiscount', discount));
  await t.refused(
    () => t.call(admin, 'BillingService', 'addDiscount', discount),
    400,
    /ya está aplicado/,
  );
  await t.ok(
    t.call(admin, 'BillingService', 'addDiscount', {
      ...discount,
      type: 'DESCUENTO',
      reason: 'Hermanos',
    }),
  );
  assert.equal(await t.count('SELECT COUNT(*) n FROM descuentos WHERE cargo_id = ?', [charge]), 2);
  assert.equal(
    await t.count(
      'SELECT COALESCE(SUM(monto_ajuste), 0) * 100 n FROM descuentos WHERE cargo_id = ?',
      [charge],
    ),
    50000,
  );
});

// ------------------------------------------------------------------------------------------------ ROB-005 jugador

test('ROB-005: two people edit the same player from the same reading — the second save is refused, nothing is undone', async () => {
  const p = await t.ok<{ id: number }>(
    t.call(admin, 'PlayerService', 'create', {
      firstName: 'Bruno',
      lastName1: 'Concurrencia',
      lastName2: null,
      birthDate: '2016-02-02',
      sex: 'M',
      phone: '5512345678',
      email: null,
      address: null,
    }),
  );
  const loaded = await t.ok<Record<string, unknown>>(t.call(admin, 'PlayerService', 'get', p.id));
  const draft = {
    firstName: loaded['firstName'],
    lastName1: loaded['lastName1'],
    lastName2: loaded['lastName2'],
    birthDate: loaded['birthDate'],
    sex: loaded['sex'],
    phone: loaded['phone'],
    email: loaded['email'],
    address: loaded['address'],
  };
  const [a, b] = await Promise.all([
    t.call(admin, 'PlayerService', 'update', p.id, { ...draft, phone: '5511111111' }, loaded),
    t.call(
      secretaria,
      'PlayerService',
      'update',
      p.id,
      { ...draft, address: 'Calle Nueva 9' },
      loaded,
    ),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 400]);
  const refused = [a, b].find((r) => r.status === 400)!;
  assert.match(
    ((await refused.json()) as { error: string }).error,
    /Otra persona modificó a este jugador/,
  );
  const [row] = await t.db.query('SELECT telefono, direccion FROM jugadores WHERE id = ?', [p.id]);
  // Exactly one of the two edits, whole: never the mix that silently dropped the other one's change.
  assert.ok(
    (row.telefono === '5511111111' && row.direccion === null) ||
      (row.telefono === '5512345678' && row.direccion === 'Calle Nueva 9'),
    JSON.stringify(row),
  );
  // Reloading and saving again works.
  const fresh = await t.ok<Record<string, unknown>>(
    t.call(secretaria, 'PlayerService', 'get', p.id),
  );
  await t.ok(
    t.call(
      secretaria,
      'PlayerService',
      'update',
      p.id,
      { ...draft, phone: fresh['phone'], address: 'Calle Nueva 9' },
      fresh,
    ),
  );
  const [final] = await t.db.query('SELECT telefono, direccion FROM jugadores WHERE id = ?', [
    p.id,
  ]);
  assert.equal(final.direccion, 'Calle Nueva 9');
  assert.equal(final.telefono, fresh['phone']);
});

test('ROB-005 regression: an update without the original values (older callers) behaves as before', async () => {
  const loaded = await t.ok<Record<string, unknown>>(t.call(admin, 'PlayerService', 'get', 1));
  const draft = {
    firstName: loaded['firstName'],
    lastName1: loaded['lastName1'],
    lastName2: loaded['lastName2'],
    birthDate: loaded['birthDate'],
    sex: loaded['sex'],
    phone: loaded['phone'],
    email: loaded['email'],
    address: 'Calle Pino 14',
  };
  await t.ok(t.call(admin, 'PlayerService', 'update', 1, draft));
  const [row] = await t.db.query('SELECT direccion FROM jugadores WHERE id = 1');
  assert.equal(row.direccion, 'Calle Pino 14');
});

// ------------------------------------------------------------------------------------------------ ROB-006 tutores y avisos

const tutor = (
  lastName1: string,
  links: { playerId: number; relationship: string; isPrimary: boolean }[],
  phone = '5598765432',
) => ({
  firstName: 'Laura',
  lastName1,
  lastName2: null,
  phone,
  email: null,
  address: null,
  links,
});

test('ROB-006: the same tutor (name and contact) registered again for the same child is refused, also with 10 at once', async () => {
  const draft = tutor('Duplicada', [{ playerId: 5, relationship: 'Madre', isPrimary: false }]);
  await t.ok(t.call(admin, 'TutorService', 'save', draft));
  const again = await statuses(
    Array.from({ length: 10 }, () => t.call(admin, 'TutorService', 'save', draft)),
  );
  assert.deepEqual(again.out, { 400: 10 });
  assert.match(
    again.errors[0]!,
    /^Posible duplicado: Laura Duplicada ya está registrado como tutor de ese jugador/,
  );
  assert.equal(
    await t.count("SELECT COUNT(*) n FROM tutores WHERE apellido_paterno = 'Duplicada'"),
    1,
  );
});

test('ROB-006: namesakes and shared phones of other families are still valid tutors', async () => {
  await t.ok(
    t.call(
      admin,
      'TutorService',
      'save',
      tutor('Homonima', [{ playerId: 5, relationship: 'Madre', isPrimary: false }]),
    ),
  );
  // Same name and phone, another child: another family (or the same person for another child — not evident).
  await t.ok(
    t.call(
      admin,
      'TutorService',
      'save',
      tutor('Homonima', [{ playerId: 1, relationship: 'Tía', isPrimary: false }]),
    ),
  );
  // Same name, same child, other contact: not evidently the same person.
  await t.ok(
    t.call(
      admin,
      'TutorService',
      'save',
      tutor('Homonima', [{ playerId: 5, relationship: 'Abuela', isPrimary: false }], '5500000001'),
    ),
  );
  assert.equal(
    await t.count("SELECT COUNT(*) n FROM tutores WHERE apellido_paterno = 'Homonima'"),
    3,
  );
});

const notice = (title: string, extra: Record<string, unknown> = {}) => ({
  title,
  message: 'Entrenamiento suspendido por lluvia.',
  startsAt: null,
  endsAt: null,
  published: true,
  categoryIds: [],
  tutorIds: [],
  coachIds: [],
  ...extra,
});

test('ROB-006: the same notice (text, validity, audience) twice the same day is registered once, also with 5 at once', async () => {
  await t.ok(t.call(admin, 'NoticeService', 'save', notice('Lluvia ROB-006')));
  const again = await statuses(
    Array.from({ length: 5 }, () =>
      t.call(admin, 'NoticeService', 'save', notice('Lluvia ROB-006')),
    ),
  );
  assert.deepEqual(again.out, { 400: 5 });
  assert.deepEqual(again.errors, [
    'El aviso «Lluvia ROB-006» ya se registró hoy con el mismo contenido y destinatarios.',
  ]);
  assert.equal(await t.count("SELECT COUNT(*) n FROM avisos WHERE titulo = 'Lluvia ROB-006'"), 1);
  // Validity sent as the form does (minutes) matches what MariaDB returns (seconds).
  const dated = notice('Junta ROB-006', {
    startsAt: '2026-10-20T08:00',
    endsAt: '2026-10-21T20:00',
  });
  await t.ok(t.call(admin, 'NoticeService', 'save', dated));
  await t.refused(() => t.call(admin, 'NoticeService', 'save', dated), 400, /ya se registró hoy/);
});

test('ROB-006: notices that differ (audience, validity, text) or a reminder another day still pass', async () => {
  await t.ok(t.call(admin, 'NoticeService', 'save', notice('Recordatorio ROB-006')));
  await t.ok(
    t.call(admin, 'NoticeService', 'save', notice('Recordatorio ROB-006', { categoryIds: [1] })),
  );
  await t.ok(
    t.call(
      admin,
      'NoticeService',
      'save',
      notice('Recordatorio ROB-006', { endsAt: '2026-10-30T20:00' }),
    ),
  );
  await t.ok(
    t.call(
      admin,
      'NoticeService',
      'save',
      notice('Recordatorio ROB-006', { message: 'Otro texto.' }),
    ),
  );
  await t.advance(24 * 3600_000); // the next day, the same reminder again
  admin = await t.login('admin@example.com');
  await t.ok(t.call(admin, 'NoticeService', 'save', notice('Recordatorio ROB-006')));
  assert.equal(
    await t.count("SELECT COUNT(*) n FROM avisos WHERE titulo = 'Recordatorio ROB-006'"),
    5,
  );
});

// ------------------------------------------------------------------------------------------------ fase integral

test("ROB-005: repeating one's own edit after a lost answer is not «otra persona»: same values, accepted", async () => {
  const loaded = await t.ok<Record<string, unknown>>(t.call(admin, 'PlayerService', 'get', 2));
  const draft = { ...loaded, address: 'Calle del reintento 1' };
  await t.ok(t.call(admin, 'PlayerService', 'update', 2, draft, loaded));
  await t.ok(t.call(admin, 'PlayerService', 'update', 2, draft, loaded));
  await t.refused(
    () => t.call(admin, 'PlayerService', 'update', 2, { ...draft, address: 'Otra' }, loaded),
    400,
    /Otra persona modificó/,
  );
});

test('ROB-006: a tutor with an older twin (registered before the rule) can still be edited', async () => {
  const draft = tutor('Historica', [{ playerId: 5, relationship: 'Madre', isPrimary: false }]);
  const a = await t.ok<{ id: number }>(t.call(admin, 'TutorService', 'save', draft));
  const b = await t.ok<{ id: number }>(
    t.call(admin, 'TutorService', 'save', { ...draft, phone: '5500000099' }),
  );
  await t.db.query(
    'UPDATE tutores SET telefono = (SELECT telefono FROM (SELECT * FROM tutores) x WHERE id = ?) WHERE id = ?',
    [a.id, b.id],
  );
  await t.db.query('UPDATE version_datos SET version = version + 1');
  await t.ok(t.call(admin, 'TutorService', 'save', { ...draft, id: b.id, address: 'Calle 8' }));
  const [row] = await t.db.query('SELECT direccion FROM tutores WHERE id = ?', [b.id]);
  assert.equal(row.direccion, 'Calle 8');
});

test('ROB-006: the same phone written with other separators is the same phone', async () => {
  const links = [{ playerId: 5, relationship: 'Madre', isPrimary: false }];
  await t.ok(t.call(admin, 'TutorService', 'save', tutor('Separadores', links, '33 1234 5678')));
  await t.refused(
    () => t.call(admin, 'TutorService', 'save', tutor('Separadores', links, '(33) 1234-5678')),
    400,
    /Posible duplicado/,
  );
});

/** Every request of `same` at once creates one row; each of `other` (a legitimate variation) is accepted. */
async function createdOnce(
  service: string,
  method: string,
  draft: Record<string, unknown>,
  table: string,
  message: RegExp,
  other: Record<string, unknown>[],
) {
  const rows = () => t.count(`SELECT COUNT(*) n FROM ${table}`);
  const start = await rows();
  const all = await statuses(
    Array.from({ length: 7 }, () => t.call(admin, service, method, draft)),
  );
  assert.deepEqual(all.out, { 200: 1, 400: 6 }, JSON.stringify(all.errors));
  assert.match(all.errors[0]!, message);
  assert.equal(await rows(), start + 1);
  for (const change of other) await t.ok(t.call(admin, service, method, { ...draft, ...change }));
  assert.equal(await rows(), start + 1 + other.length);
}

test('ROB-006: a training session resent by the browser (7 identical requests) is programmed once', async () => {
  const draft = {
    categoryId: 1,
    venueId: 1,
    coachId: null,
    scheduleId: null,
    date: '2026-12-09',
    startTime: '07:00',
    endTime: '08:00',
    objective: 'Reenvío',
  };
  await createdOnce(
    'TrainingService',
    'program',
    draft,
    'sesiones_entrenamiento',
    /ya está programada/,
    [
      { startTime: '08:00', endTime: '09:00' },
      { date: '2026-12-10' },
      { categoryId: 3 },
      { venueId: 2 },
    ],
  );
  // A cancelled one leaves the slot free.
  const [s] = await t.db.query("SELECT id FROM sesiones_entrenamiento WHERE fecha = '2026-12-10'");
  await t.ok(t.call(admin, 'TrainingService', 'setStatus', Number(s.id), 'CANCELADO', 'Lluvia'));
  await t.ok(t.call(admin, 'TrainingService', 'program', { ...draft, date: '2026-12-10' }));
});

test('ROB-006: the same recurring schedule is created once', () =>
  createdOnce(
    'ScheduleService',
    'save',
    { categoryId: 1, venueId: 1, weekday: 7, startTime: '07:00', endTime: '08:00' },
    'horarios_entrenamiento',
    /Ese horario ya existe/,
    [{ weekday: 6 }, { startTime: '08:00', endTime: '09:00' }, { categoryId: 3 }],
  ));

test("ROB-006: the same competition is created once; next season's edition is another one", () =>
  createdOnce(
    'CompetitionService',
    'save',
    {
      seasonId: 2,
      name: 'Copa Reenvío',
      type: 'TORNEO',
      organizer: null,
      contact: null,
      startDate: '2026-12-01',
      endDate: '2026-12-20',
      status: 'PLANIFICADA',
      notes: null,
    },
    'competencias',
    /Ya existe la competencia/,
    [{ seasonId: 1 }, { startDate: '2026-12-02' }, { type: 'LIGA' }],
  ));

test('ROB-006: the same match is scheduled once', async () => {
  const [m] = await t.db.query(
    'SELECT competencia_categoria_id cc, rival_id r FROM partidos WHERE rival_id IS NOT NULL LIMIT 1',
  );
  const draft = {
    competitionCategoryId: Number(m.cc),
    opponentId: Number(m.r),
    venueId: 1,
    date: '2026-11-14',
    time: '10:00',
    homeAway: 'LOCAL',
    notes: null,
  };
  await createdOnce('MatchService', 'schedule', draft, 'partidos', /ya está programado/, [
    { time: '12:00' },
    { date: '2026-11-15' },
  ]);
});
