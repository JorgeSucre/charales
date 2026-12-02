/**
 * api/table-fingerprint.ts: the «nothing was written» check of test-db.ts and setup.test.ts. On a temporary database
 * `ef_fp_<pid>_<random>` (kept at the end, like every suite's): the same rows give the same fingerprint however and
 * whenever they were written — also before and after FLUSH TABLES, where CHECKSUM TABLE changes on MariaDB 10.11 with
 * a STORED generated column — and every kind of change is seen.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import mariadb, { type Connection } from 'mariadb';
import { releaseTestDatabase, serverOptions, uniqueTestDatabase } from './schema.ts';
import { tableFingerprints } from './table-fingerprint.ts';

const DB = uniqueTestDatabase('ef_fp');
let conn: Connection;
const fp = () => tableFingerprints(conn, DB);

// The shape where CHECKSUM TABLE was seen to change after FLUSH TABLES (VARCHAR + STORED generated + UNIQUE on it),
// NULLs, text, DECIMAL, DATETIME(3), and a table without a primary key (duplicates must count).
const SCHEMA = `
CREATE TABLE t (
  a BIGINT UNSIGNED NOT NULL,
  b BIGINT UNSIGNED NOT NULL,
  texto VARCHAR(50) NULL,
  importe DECIMAL(10,2) NULL,
  fecha DATETIME(3) NULL,
  principal TINYINT(1) NOT NULL DEFAULT 0,
  g BIGINT UNSIGNED GENERATED ALWAYS AS (IF(principal, b, NULL)) STORED,
  PRIMARY KEY (a, b),
  UNIQUE KEY uq_g (g)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE sin_clave (v VARCHAR(10) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`;

before(async () => {
  conn = await mariadb.createConnection(serverOptions(process.env));
  await conn.query(
    `CREATE DATABASE \`${DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; USE \`${DB}\`; ${SCHEMA}`,
  );
  // Written and then changed, as the services do.
  await conn.query(
    `INSERT INTO t (a, b, texto, importe, fecha, principal) VALUES
       (1, 1, NULL, NULL, NULL, 1), (1, 2, '', 0.00, '2026-12-01 00:00:00.000', 0),
       (2, 3, 'NULL', 1.50, '2026-02-28 23:59:59.999', 1), (3, 4, 'Ñandú «año»', -99999999.99, NULL, 0);
     UPDATE t SET principal = 0 WHERE b = 1; UPDATE t SET principal = 1 WHERE b = 4;
     INSERT INTO sin_clave VALUES ('x'), ('x'), ('y');`,
  );
});
after(async () => {
  await conn.end();
  await releaseTestDatabase(DB);
});

test('the same rows give the same fingerprint before and after FLUSH TABLES, and on every call', async () => {
  const first = await fp();
  assert.deepEqual(Object.keys(first), ['sin_clave', 't']);
  assert.match(first['t']!, /^4:[0-9a-f]{64}$/);
  assert.deepEqual(await fp(), first);
  await conn.query(`FLUSH TABLES \`${DB}\`.t, \`${DB}\`.sin_clave`);
  assert.deepEqual(await fp(), first);
});

test('the same rows written once, in another order, give the same fingerprint (path and order do not matter)', async () => {
  const other = uniqueTestDatabase('ef_fp');
  await conn.query(
    `CREATE DATABASE \`${other}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; USE \`${other}\`; ${SCHEMA}
     INSERT INTO sin_clave VALUES ('y'), ('x'), ('x');
     INSERT INTO t (a, b, texto, importe, fecha, principal) VALUES
       (3, 4, 'Ñandú «año»', -99999999.99, NULL, 1), (2, 3, 'NULL', 1.50, '2026-02-28 23:59:59.999', 1),
       (1, 2, '', 0.00, '2026-12-01 00:00:00.000', 0), (1, 1, NULL, NULL, NULL, 0);
     USE \`${DB}\``,
  );
  try {
    assert.deepEqual(await tableFingerprints(conn, other), await fp());
  } finally {
    await releaseTestDatabase(other);
  }
});

for (const [what, change, undo, table] of [
  [
    'NULL → the text NULL',
    "UPDATE t SET texto = 'NULL' WHERE b = 1",
    'UPDATE t SET texto = NULL WHERE b = 1',
    't',
  ],
  [
    'NULL → empty text',
    "UPDATE t SET texto = '' WHERE b = 1",
    'UPDATE t SET texto = NULL WHERE b = 1',
    't',
  ],
  [
    'empty text → NULL',
    'UPDATE t SET texto = NULL WHERE b = 2',
    "UPDATE t SET texto = '' WHERE b = 2",
    't',
  ],
  [
    'a cent',
    'UPDATE t SET importe = 1.51 WHERE b = 3',
    'UPDATE t SET importe = 1.50 WHERE b = 3',
    't',
  ],
  [
    '0.00 → NULL',
    'UPDATE t SET importe = NULL WHERE b = 2',
    'UPDATE t SET importe = 0.00 WHERE b = 2',
    't',
  ],
  [
    'one millisecond',
    "UPDATE t SET fecha = '2026-02-28 23:59:59.998' WHERE b = 3",
    "UPDATE t SET fecha = '2026-02-28 23:59:59.999' WHERE b = 3",
    't',
  ],
  [
    'an accent',
    "UPDATE t SET texto = 'Nandú «año»' WHERE b = 4",
    "UPDATE t SET texto = 'Ñandú «año»' WHERE b = 4",
    't',
  ],
  [
    'the generated column',
    'UPDATE t SET principal = 0 WHERE b = 4',
    'UPDATE t SET principal = 1 WHERE b = 4',
    't',
  ],
  ['a key column', 'UPDATE t SET a = 9 WHERE b = 2', 'UPDATE t SET a = 1 WHERE b = 2', 't'],
  ['a deleted row', 'DELETE FROM t WHERE b = 1', 'INSERT INTO t (a, b) VALUES (1, 1)', 't'],
  [
    'same count, other duplicates',
    "DELETE FROM sin_clave WHERE v = 'x' LIMIT 1; INSERT INTO sin_clave VALUES ('y')",
    "DELETE FROM sin_clave WHERE v = 'y' LIMIT 1; INSERT INTO sin_clave VALUES ('x')",
    'sin_clave',
  ],
] as const)
  test(`sees ${what}, only in its table, and is equal again once undone`, async () => {
    const before_ = await fp();
    await conn.query(change);
    const changed = await fp();
    assert.notEqual(changed[table], before_[table]);
    for (const other of Object.keys(before_).filter((n) => n !== table))
      assert.equal(changed[other], before_[other], `${other} no cambió`);
    await conn.query(undo);
    assert.deepEqual(await fp(), before_);
  });

test('except leaves a table out', async () => {
  assert.deepEqual(Object.keys(await tableFingerprints(conn, DB, ['t'])), ['sin_clave']);
});
