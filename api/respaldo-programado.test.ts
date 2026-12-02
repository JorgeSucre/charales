/**
 * deploy/mariadb/respaldo-programado.sh (IND3-01, IND3-02; audit of 93a16d2: IND4-03, IND4-04, IND4-05). Runs the real
 * script with a fake `mariadb-dump` and a fake `gpg` first in PATH: no database and no key are touched.
 *
 * The script also copies the daily backup to semanal/ on Sundays and to mensual/ on the 1st. The calendar comes from a
 * fake `date` that fixes only `+%u` (weekday) and `+%d` (day of month) and hands everything else to the real one, so the
 * result does not depend on the day the tests run (they failed every 1st and every Sunday).
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = 'deploy/mariadb/respaldo-programado.sh';
/** Everything these tests write (fake data only), removed at the end. */
const ROOT = mkdtempSync(join(tmpdir(), 'respaldo-prueba-'));
after(() => rmSync(ROOT, { recursive: true, force: true }));
const EVENT =
  '/*!50106 CREATE*/ /*!50106 EVENT `ev_cargos_vencidos` ON SCHEDULE EVERY 1 DAY DO CALL marcar_cargos_vencidos() */ ;;';
const PROCEDURE = 'CREATE DEFINER=`app`@`localhost` PROCEDURE `marcar_cargos_vencidos`()';
const DATA_WITH_THE_TEXT =
  "INSERT INTO `auditoria` VALUES (1,'nota','CREATE PROCEDURE `marcar_cargos_vencidos`() copiado en un dato');";

/** The real `date`, found before any fake is first in PATH. */
const REAL_DATE = spawnSync('sh', ['-c', 'command -v date'], { encoding: 'utf8' }).stdout.trim();
/** A day of the calendar as the script asks for it: `date +%u` (1 = Monday … 7 = Sunday) and `date +%d` (01–31). */
interface Day {
  weekday: string;
  dayOfMonth: string;
}
/** A Wednesday the 15th: neither weekly nor monthly. */
const ORDINARY: Day = { weekday: '3', dayOfMonth: '15' };

/**
 * A PATH with a fake mariadb-dump that prints `body` (after `sleep` seconds), a gpg that copies its input and a date
 * that answers `+%u` and `+%d` for `day` (any other format, like the file name's, goes to the real date).
 */
function fakes(body: string[], sleep = 0, day: Day = ORDINARY): string {
  const bin = mkdtempSync(join(ROOT, 'respaldo-bin-'));
  const dump = join(bin, 'mariadb-dump');
  writeFileSync(
    dump,
    `#!/bin/sh\n${sleep ? `sleep ${sleep}\n` : ''}cat <<'FIN'\n${[...body, '-- Dump completed on 2026-11-05'].join('\n')}\nFIN\n`,
  );
  const gpg = join(bin, 'gpg');
  writeFileSync(
    gpg,
    '#!/bin/sh\nwhile [ $# -gt 1 ]; do case "$1" in --output) OUT="$2"; shift;; esac; shift; done\ncp "$1" "$OUT"\n',
  );
  const date = join(bin, 'date');
  writeFileSync(
    date,
    `#!/bin/sh\ncase "$*" in\n  +%u) echo ${day.weekday} ;;\n  +%d) echo ${day.dayOfMonth} ;;\n  *) exec ${REAL_DATE} "$@" ;;\nesac\n`,
  );
  chmodSync(dump, 0o755);
  chmodSync(gpg, 0o755);
  chmodSync(date, 0o755);
  return bin;
}
const env = (bin: string) => ({
  ...process.env,
  PATH: `${bin}:${process.env['PATH']}`,
  BACKUP_GPG_RECIPIENT: 'prueba@example.com',
});
/** Every file left under `dir`, recursively (hidden ones too). */
const files = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name));

test('a dump with the procedure is encrypted and nothing in clear is left', () => {
  const dir = mkdtempSync(join(ROOT, 'respaldo-ok-'));
  const run = spawnSync('sh', [SCRIPT, 'ef_falsa', dir], {
    env: env(fakes([EVENT, PROCEDURE])),
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  const left = files(dir);
  assert.equal(left.length, 1, left.join(', '));
  assert.match(left[0]!, /diario\/ef_falsa_.*\.sql\.gz\.gpg$/);
});

for (const [why, body] of [
  ['only the EVENT names it (IND3-01)', [EVENT]],
  ['the text is in the data, not a routine (IND4-03)', [EVENT, DATA_WITH_THE_TEXT]],
] as const)
  test(`a dump without the procedure fails: ${why}`, () => {
    const dir = mkdtempSync(join(ROOT, 'respaldo-sin-'));
    const run = spawnSync('sh', [SCRIPT, 'ef_falsa', dir], {
      env: env(fakes([...body])),
      encoding: 'utf8',
    });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /no contiene el procedimiento/);
    assert.deepEqual(files(dir), [], 'no backup and nothing in clear');
  });

// dash (Debian's /bin/sh) skips the EXIT trap on a signal, unlike bash: both are checked when installed.
const SHELLS = ['sh', ...(spawnSync('sh', ['-c', 'command -v dash']).status === 0 ? ['dash'] : [])];
for (const shell of SHELLS)
  for (const signal of ['SIGTERM', 'SIGHUP', 'SIGINT'] as const)
    test(`${shell}: ${signal} during the dump leaves nothing in clear (IND3-02, IND4-05)`, async () => {
      const dir = mkdtempSync(join(ROOT, 'respaldo-senal-'));
      const child = spawn(shell, [SCRIPT, 'ef_falsa', dir], {
        env: env(fakes([EVENT, PROCEDURE], 2)),
        detached: true, // its own process group: the signal reaches the script and the dump, as a timer would
        stdio: 'ignore',
      });
      await new Promise((r) => setTimeout(r, 500));
      process.kill(-child.pid!, signal);
      const code = await new Promise<number | null>((r) => child.once('exit', (c) => r(c)));
      assert.notEqual(code, 0);
      assert.deepEqual(files(dir), []);
    });

test('what a killed run left (KILL can not be trapped) is removed by the next one', () => {
  const dir = mkdtempSync(join(ROOT, 'respaldo-kill-'));
  const stale = join(dir, '.trabajo.viejo');
  spawnSync('mkdir', ['-p', stale]);
  writeFileSync(join(stale, 'volcado.sql.gz'), 'en claro');
  spawnSync('touch', ['-t', '202601010000', stale]);
  const run = spawnSync('sh', [SCRIPT, 'ef_falsa', dir], {
    env: env(fakes([EVENT, PROCEDURE])),
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(
    files(dir).every((f) => f.endsWith('.gpg')),
    files(dir).join(', '),
  );
});

/** The files under `dir`, relative to it, sorted. */
const tree = (dir: string): string[] =>
  files(dir)
    .map((f) => f.slice(dir.length + 1))
    .sort();

// Calendar limits: the daily copy always; the weekly one only on Sunday (7), the monthly one only on the 1st.
for (const [label, day, copies] of [
  ['Wednesday 15th: daily only', ORDINARY, ['diario']],
  [
    'Monday 2nd (day after the monthly): daily only',
    { weekday: '1', dayOfMonth: '02' },
    ['diario'],
  ],
  [
    'Saturday 31st (day before Sunday and the 1st): daily only',
    { weekday: '6', dayOfMonth: '31' },
    ['diario'],
  ],
  ['Sunday 14th: daily + weekly', { weekday: '7', dayOfMonth: '14' }, ['diario', 'semanal']],
  ['Tuesday 1st: daily + monthly', { weekday: '2', dayOfMonth: '01' }, ['diario', 'mensual']],
  [
    'Sunday 1st: daily + weekly + monthly',
    { weekday: '7', dayOfMonth: '01' },
    ['diario', 'mensual', 'semanal'],
  ],
] as const)
  test(`calendar: ${label}`, () => {
    const dir = mkdtempSync(join(ROOT, 'respaldo-cal-'));
    const run = spawnSync('sh', [SCRIPT, 'ef_falsa', dir], {
      env: env(fakes([EVENT, PROCEDURE], 0, day)),
      encoding: 'utf8',
    });
    assert.equal(run.status, 0, run.stderr);
    const left = tree(dir);
    assert.deepEqual(
      left.map((f) => f.split('/')[0]),
      [...copies],
      left.join(', '),
    );
    // One backup, the same bytes in every folder, named after the real date (only %u and %d are fixed).
    const names = new Set(left.map((f) => f.split('/')[1]));
    assert.equal(names.size, 1, left.join(', '));
    assert.match([...names][0]!, /^ef_falsa_\d{4}-\d{2}-\d{2}_\d{6}\.sql\.gz\.gpg$/);
    const bytes = left.map((f) => readFileSync(join(dir, f)).toString('base64'));
    assert.ok(
      bytes.every((b) => b === bytes[0]),
      'the copies are identical to the daily backup',
    );
    // The script prints the daily one: the path a timer would log.
    assert.equal(run.stdout.trim(), join(dir, left[0]!));
  });

test('retention keeps what is inside its window and never touches anything that is not its own .gpg', () => {
  const dir = mkdtempSync(join(ROOT, 'respaldo-ret-'));
  const DAY = 24 * 3600 * 1000;
  const aged = (path: string, days: number) => {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), 'respaldo anterior');
    const when = new Date(Date.now() - days * DAY);
    utimesSync(join(dir, path), when, when);
  };
  // find -mtime +N removes files N+1 full days old or more; half days keep clear of the limit.
  aged('diario/kept-6.gpg', 6.5);
  aged('diario/removed-8.gpg', 8.5);
  aged('semanal/kept-27.gpg', 27.5);
  aged('semanal/removed-29.gpg', 29.5);
  aged('mensual/kept-364.gpg', 364.5);
  aged('mensual/removed-366.gpg', 366.5);
  aged('diario/not-a-backup.sql.gz', 400); // not .gpg: never removed
  aged('old-outside.gpg', 400); // outside its three folders: never removed
  const run = spawnSync('sh', [SCRIPT, 'ef_falsa', dir], {
    env: env(fakes([EVENT, PROCEDURE])),
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  const left = tree(dir).filter((f) => !/ef_falsa_/.test(f));
  assert.deepEqual(left, [
    'diario/kept-6.gpg',
    'diario/not-a-backup.sql.gz',
    'mensual/kept-364.gpg',
    'old-outside.gpg',
    'semanal/kept-27.gpg',
  ]);
  assert.equal(tree(dir).filter((f) => /ef_falsa_/.test(f)).length, 1, 'the new backup is there');
});
