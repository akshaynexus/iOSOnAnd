// Tiny D1 access helper for the iOSOnAnd tracker (Workers runtime).
// No ORM, no runtime dependencies: raw prepared statements against the
// D1 binding. Keep the server bundle lean (no heavy top-level imports).
//
// Wave-2 contract:
//   getDb()                          -> D1Database (reads binding internally)
//   queryAll<T>(sql, params?)        -> Promise<T[]>
//   queryFirst<T>(sql, params?)      -> Promise<T | null>
//   exec(sql, params?)               -> Promise<void>
//
// Binding source: `env` from 'cloudflare:workers' (the Worker's environment,
// which carries the DB binding from wrangler.jsonc `d1_databases`).

import { env } from "cloudflare:workers";

// Minimal structural D1 typings (dependency-free: no @cloudflare/workers-types
// import, so this file has zero runtime imports besides the Workers `env`).
export interface D1Result<T> {
  results: T[];
  success: boolean;
}

export interface D1ExecResult {
  success: boolean;
}

export interface D1PreparedStatement {
  bind(...params: unknown[]): D1PreparedStatement;
  first<T>(column?: string): Promise<T | null>;
  all<T>(): Promise<D1Result<T>>;
  run(): Promise<D1ExecResult>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
}

interface WorkerEnv {
  DB: D1Database;
}

export function getDb(): D1Database {
  const db = (env as unknown as WorkerEnv).DB;
  if (!db) {
    throw new Error("Missing D1 binding: DB (check wrangler.jsonc d1_databases)");
  }
  return db;
}

export interface BatchQuery {
  sql: string;
  params?: unknown[];
}

export async function queryAll<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  const out = await getDb().prepare(sql).bind(...params).all<T>();
  return out.results ?? [];
}

/** Run multiple read statements in a single D1 round-trip. */
export async function queryBatch(queries: BatchQuery[]): Promise<unknown[][]> {
  if (!queries.length) return [];
  const db = getDb();
  const stmts = queries.map((q) => (q.params?.length ? db.prepare(q.sql).bind(...q.params) : db.prepare(q.sql)));
  const res = await db.batch(stmts);
  return res.map((r) => r.results ?? []);
}

export const D1_CHUNK = 90; // D1 allows at most 100 bound parameters per statement

/** Build chunked `IN (?, ...)` queries so callers can batch them in one D1 round-trip. */
export function chunkQueries(sqlBefore: string, sqlAfter: string, keys: Array<string | number>): BatchQuery[] {
  const out: BatchQuery[] = [];
  for (let i = 0; i < keys.length; i += D1_CHUNK) {
    const part = keys.slice(i, i + D1_CHUNK);
    if (!part.length) continue;
    out.push({ sql: `${sqlBefore} IN (${part.map(() => "?").join(", ")}) ${sqlAfter}`, params: part });
  }
  return out;
}

/** Run all chunks of an `IN (?, ...)` query in a single D1 batch round-trip. */
export async function queryInChunks<T>(sqlBefore: string, sqlAfter: string, keys: Array<string | number>): Promise<T[]> {
  if (!keys.length) return [];
  const batches = await queryBatch(chunkQueries(sqlBefore, sqlAfter, keys));
  return batches.flat() as T[];
}

export async function queryFirst<T>(sql: string, params: unknown[] = []): Promise<T | null> {
  return getDb().prepare(sql).bind(...params).first<T>();
}

export async function exec(sql: string, params: unknown[] = []): Promise<void> {
  await getDb().prepare(sql).bind(...params).run();
}

/** Run multiple write statements atomically in a single D1 batch transaction. */
export async function execBatch(queries: BatchQuery[]): Promise<void> {
  if (!queries.length) return;
  const db = getDb();
  const stmts = queries.map((q) => (q.params?.length ? db.prepare(q.sql).bind(...q.params) : db.prepare(q.sql)));
  await db.batch(stmts);
}
