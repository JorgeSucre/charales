/**
 * db/mariadb/scripts/verify-backup.sh (HU-076). Runs the real script, with the `mariadb` client (~/.my.cnf, as in the CI),
 * on two temporary databases `ef_vbk_<pid>_<random>_a|b`, kept at the end like every suite's. Each change made to the
 * copy must be reported, and undone it must be OK again: identical data must never depend on how or when it was
 * written (CHECKSUM TABLE did, with STORED generated columns: tutor_jugador on MariaDB 10.11).
 */
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const RUN = `ef_vbk_${process.pid}_${randomBytes(4).toString('hex')}`;
const A = `${RUN}_a`;
const B = `${RUN}_b`;

function sql(statements: string, db = ''): string {
  const run = spawnSync('mariadb', ['-N', '--batch', ...(db ? [db] : [])], {
    input: statements,
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
}
function verify(src = A, dst = B) {
  return spawnSync('sh', ['db/mariadb/scripts/verify-backup.sh', src, dst], { encoding: 'utf8' });
}

/**
 * Like tutor_jugador: a STORED generated column with a UNIQUE key, NULLs, text, DECIMAL, DATETIME(3), plus a table
 * without primary key (duplicates count), a procedure, an event, a trigger and a view.
 */
const SCHEMA = `
CREATE TABLE t (
  id INT PRIMARY KEY,
  texto VARCHAR(50) NULL,
  importe DECIMAL(10,2) NULL,
  fecha DATETIME(3) NULL,
  principal TINYINT(1) NOT NULL DEFAULT 0,
  ref BIGINT UNSIGNED NOT NULL,
  g BIGINT UNSIGNED GENERATED ALWAYS AS (IF(principal, ref, NULL)) STORED,
  UNIQUE KEY uq_g (g)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE sin_clave (v VARCHAR(10) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE PROCEDURE p() SELECT 1;
CREATE EVENT ev ON SCHEDULE EVERY 1 DAY DISABLE DO CALL p();
CREATE TRIGGER tr BEFORE INSERT ON sin_clave FOR EACH ROW SET NEW.v = TRIM(NEW.v);
CREATE VIEW vista AS SELECT id, texto FROM t;
`;
const ROWS = [
  '(1, NULL, NULL, NULL, 0, 10)',
  "(2, '', 0.00, '2026-12-01 00:00:00.000', 1, 20)",
  "(3, 'NULL', 1.50, '2026-02-28 23:59:59.999', 0, 30)",
  "(4, 'Ñandú «año»', -99999999.99, '2026-08-01 09:00:00.001', 1, 40)",
].join(', ');

before(() => {
  for (const db of [A, B])
    sql(
      `CREATE DATABASE ${db} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; USE ${db};\n${SCHEMA}`,
    );
  // A: written and then changed, as the app does; B: the same final rows written once, in another order.
  sql(
    `INSERT INTO t (id, texto, importe, fecha, principal, ref) VALUES (1, NULL, NULL, NULL, 1, 10),
       (2, '', 0.00, '2026-12-01 00:00:00.000', 0, 20), (3, 'NULL', 1.50, '2026-02-28 23:59:59.999', 0, 30),
       (4, 'Ñandú «año»', -99999999.99, '2026-08-01 09:00:00.001', 1, 40);
     UPDATE t SET principal = 0 WHERE id = 1; UPDATE t SET principal = 1 WHERE id = 2;
     INSERT INTO sin_clave VALUES ('x'), ('x'), ('y');`,
    A,
  );
  sql(
    `INSERT INTO sin_clave VALUES ('y'), ('x'), ('x');
     INSERT INTO t (id, texto, importe, fecha, principal, ref) VALUES ${ROWS};`,
    B,
  );
});

test('the same rows and objects are OK, whatever order or path wrote them, before and after FLUSH TABLES', () => {
  for (const step of ['written', 'flushed']) {
    if (step === 'flushed') sql('FLUSH TABLES');
    const run = verify();
    assert.equal(run.status, 0, `${step}: ${run.stdout}${run.stderr}`);
    assert.match(run.stdout, /Tablas comparadas: 2\n/);
    assert.match(run.stdout, /Rutinas, eventos, triggers y vistas comparados: 4\n/);
    assert.match(run.stdout, /RESULTADO: OK/);
  }
});

for (const [what, change, undo, kind] of [
  [
    'NULL → the text NULL',
    "UPDATE t SET texto = 'NULL' WHERE id = 1",
    'UPDATE t SET texto = NULL WHERE id = 1',
    'datos',
  ],
  [
    'NULL → empty text',
    "UPDATE t SET texto = '' WHERE id = 1",
    'UPDATE t SET texto = NULL WHERE id = 1',
    'datos',
  ],
  [
    'empty text → NULL',
    'UPDATE t SET texto = NULL WHERE id = 2',
    "UPDATE t SET texto = '' WHERE id = 2",
    'datos',
  ],
  [
    'a cent in a DECIMAL',
    'UPDATE t SET importe = 1.51 WHERE id = 3',
    'UPDATE t SET importe = 1.50 WHERE id = 3',
    'datos',
  ],
  [
    '0.00 → NULL',
    'UPDATE t SET importe = NULL WHERE id = 2',
    'UPDATE t SET importe = 0.00 WHERE id = 2',
    'datos',
  ],
  [
    'one millisecond in a DATETIME',
    "UPDATE t SET fecha = '2026-02-28 23:59:59.998' WHERE id = 3",
    "UPDATE t SET fecha = '2026-02-28 23:59:59.999' WHERE id = 3",
    'datos',
  ],
  [
    'an accent in a text',
    "UPDATE t SET texto = 'Nandú «año»' WHERE id = 4",
    "UPDATE t SET texto = 'Ñandú «año»' WHERE id = 4",
    'datos',
  ],
  [
    'the generated column (via its source)',
    'UPDATE t SET principal = 0 WHERE id = 4',
    'UPDATE t SET principal = 1 WHERE id = 4',
    'datos',
  ],
  [
    'same row count, other duplicates (no primary key)',
    "DELETE FROM sin_clave WHERE v = 'x' LIMIT 1; INSERT INTO sin_clave VALUES ('y')",
    "DELETE FROM sin_clave WHERE v = 'y' LIMIT 1; INSERT INTO sin_clave VALUES ('x')",
    'datos',
  ],
  [
    'a missing row',
    'DELETE FROM t WHERE id = 1',
    'INSERT INTO t (id, ref) VALUES (1, 10)',
    'datos',
  ],
  [
    'a column type',
    'ALTER TABLE t MODIFY texto VARCHAR(60) NULL',
    'ALTER TABLE t MODIFY texto VARCHAR(50) NULL',
    'esquema',
  ],
  [
    'an index',
    'ALTER TABLE t ADD INDEX ix_ref (ref)',
    'ALTER TABLE t DROP INDEX ix_ref',
    'esquema',
  ],
  ['a missing procedure', 'DROP PROCEDURE p', 'CREATE PROCEDURE p() SELECT 1', 'objetos'],
  [
    'a procedure body',
    'DROP PROCEDURE p; CREATE PROCEDURE p() SELECT 2',
    'DROP PROCEDURE p; CREATE PROCEDURE p() SELECT 1',
    'objetos',
  ],
  ['an event enabled', 'ALTER EVENT ev ENABLE', 'ALTER EVENT ev DISABLE', 'objetos'],
  [
    'a missing trigger',
    'DROP TRIGGER tr',
    'CREATE TRIGGER tr BEFORE INSERT ON sin_clave FOR EACH ROW SET NEW.v = TRIM(NEW.v)',
    'objetos',
  ],
  [
    'a view',
    'CREATE OR REPLACE VIEW vista AS SELECT id FROM t',
    'CREATE OR REPLACE VIEW vista AS SELECT id, texto FROM t',
    'objetos',
  ],
  [
    'an extra table in the copy',
    'CREATE TABLE extra (id INT PRIMARY KEY)',
    'DROP TABLE extra',
    'tablas',
  ],
] as const)
  test(`detects ${what}, and is OK again once undone`, () => {
    sql(change, B);
    const run = verify();
    assert.equal(run.status, 1, run.stdout);
    assert.match(run.stdout, /RESULTADO: DIFERENCIAS/);
    const expected = {
      datos: /DIFERENTE \(datos\)/,
      esquema: /DIFERENTE \(esquema/,
      objetos: /DIFERENTE: rutinas, eventos, triggers o vistas/,
      tablas: /DIFERENTE: tablas — sólo en .*: — sólo en .*: extra/,
    }[kind];
    assert.match(run.stdout, expected);
    sql(undo, B);
    const again = verify();
    assert.equal(again.status, 0, again.stdout);
  });

test('a database that does not exist is an error, not a comparison', () => {
  const run = verify(A, `${RUN}_no_existe`);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /no existe la base/);
});

test('backup.sh → restore.sh into a new database → verify-backup.sh: identical', () => {
  const dir = mkdtempSync(join(tmpdir(), 'verificar-'));
  try {
    const backup = spawnSync('sh', ['db/mariadb/scripts/backup.sh', A, dir], { encoding: 'utf8' });
    assert.equal(backup.status, 0, backup.stderr);
    const restored = `${RUN}_r`;
    const restore = spawnSync(
      'sh',
      ['db/mariadb/scripts/restore.sh', backup.stdout.trim(), restored],
      {
        encoding: 'utf8',
      },
    );
    assert.equal(restore.status, 0, restore.stderr);
    const run = verify(A, restored);
    assert.equal(run.status, 0, run.stdout);
    // And restore.sh never writes over an existing database.
    const again = spawnSync(
      'sh',
      ['db/mariadb/scripts/restore.sh', backup.stdout.trim(), restored],
      {
        encoding: 'utf8',
      },
    );
    assert.equal(again.status, 1);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
