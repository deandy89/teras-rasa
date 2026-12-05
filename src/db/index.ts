import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { drizzle as drizzlePg, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import path from "node:path";
import fs from "node:fs";
import * as schema from "./schema";

export type AppDatabase = NodePgDatabase<typeof schema>;

type GlobalDbState = {
  db?: AppDatabase;
  pglite?: PGlite;
  pool?: Pool;
  bootstrapped?: boolean;
  bootstrapPromise?: Promise<void>;
};

const globalForDb = globalThis as unknown as {
  __terasRasaDb?: GlobalDbState;
};

export function getDbState(): GlobalDbState {
  if (!globalForDb.__terasRasaDb) {
    globalForDb.__terasRasaDb = {};
  }
  return globalForDb.__terasRasaDb;
}

export function isExternalPostgres(): boolean {
  return (
    process.env.USE_EMBEDDED_TEST_DB !== "1" &&
    Boolean(process.env.DATABASE_URL?.trim())
  );
}

export function getDb(): AppDatabase {
  const state = getDbState();
  if (state.db) return state.db;

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (process.env.USE_EMBEDDED_TEST_DB !== "1" && databaseUrl) {
    const isLocalHost =
      databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1");
    const pool = new Pool({
      connectionString: databaseUrl,
      ssl: isLocalHost ? false : { rejectUnauthorized: false },
      max: 10,
    });
    state.pool = pool;
    state.db = drizzlePg(pool, { schema });
    return state.db;
  }

  const dataDir = process.env.PGLITE_DATA_DIR
    ? path.resolve(process.env.PGLITE_DATA_DIR)
    : path.resolve(process.cwd(), ".data", "teras-rasa-pg");
  fs.mkdirSync(dataDir, { recursive: true });
  const pglite = new PGlite(dataDir);
  state.pglite = pglite;
  state.db = drizzlePglite(pglite, { schema }) as unknown as AppDatabase;
  return state.db;
}

export async function runRawSql(sqlText: string): Promise<void> {
  const state = getDbState();
  getDb();
  if (state.pool) {
    await state.pool.query(sqlText);
  } else if (state.pglite) {
    await state.pglite.exec(sqlText);
  }
}
