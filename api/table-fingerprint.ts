/**
 * Content fingerprints of tables, for the tests that check «nothing was written» (test-db.ts `unchanged`,
 * setup.test.ts `snapshot`). The same method as db/mariadb/scripts/verify-backup.sh.
 *
 * Why not CHECKSUM TABLE: on MariaDB 10.11 its value for a table with a STORED generated column (tutor_jugador,
 * jugador_categoria…) changes with the SAME rows depending on the state of the table in the server's cache — before
 * and after FLUSH TABLES (reproduced; MDEV-32079). A check of «nothing changed» built on it can fail with nothing
 * changed, or pass by luck.
 *
 * Per row: SHA-256 of HEX(QUOTE(column)) for every column in order (QUOTE tells NULL from 'NULL' and from '', keeps the
 * DECIMAL scale and the fractions of a second; HEX keeps the separator out of the values). The row hashes are sorted
 * (row order and physical layout don't matter, duplicates count) and digested in Node together with the row count.
 */
import { createHash } from 'node:crypto';

/** A pool or a connection of the `mariadb` driver. */
export interface Queryable {
  query(sql: string, values?: unknown[]): Promise<unknown>;
}

const id = (name: string) => `\`${name.replaceAll('`', '``')}\``;

/** The columns of every base table of `schema`, in order. */
async function columnsOf(q: Queryable, schema: string): Promise<Map<string, string[]>> {
  const rows = (await q.query(
    `SELECT c.TABLE_NAME AS t, c.COLUMN_NAME AS c
       FROM information_schema.COLUMNS c
       JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
      WHERE c.TABLE_SCHEMA = ? AND t.TABLE_TYPE = 'BASE TABLE'
      ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION`,
    [schema],
  )) as { t: string; c: string }[];
  const tables = new Map<string, string[]>();
  for (const { t, c } of rows) tables.set(t, [...(tables.get(t) ?? []), c]);
  return tables;
}

/** «<rows>:<sha256>» of one table's content. */
async function fingerprint(q: Queryable, schema: string, table: string, columns: string[]) {
  const rows = (await q.query(
    `SELECT SHA2(CONCAT_WS(',', ${columns.map((c) => `HEX(QUOTE(${id(c)}))`).join(', ')}), 256) AS h
       FROM ${id(schema)}.${id(table)} ORDER BY h`,
  )) as { h: string }[];
  const digest = createHash('sha256');
  for (const { h } of rows) digest.update(h);
  return `${rows.length}:${digest.digest('hex')}`;
}

/** Fingerprint of every base table of `schema` but `except`, by table name. */
export async function tableFingerprints(
  q: Queryable,
  schema: string,
  except: readonly string[] = [],
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const [table, columns] of await columnsOf(q, schema))
    if (!except.includes(table)) result[table] = await fingerprint(q, schema, table, columns);
  return result;
}
