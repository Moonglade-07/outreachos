import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { getSqliteDbPath } from "../lib/config.ts";
import * as schema from "./schema.ts";

type DbInstance = BetterSQLite3Database<typeof schema>;

const globalForDb = globalThis as typeof globalThis & {
  __outreachosSqlite?: Database.Database;
  __outreachosDb?: DbInstance;
};

function createConnection(): { sqlite: Database.Database; db: DbInstance } {
  const dbPath = path.resolve(process.cwd(), getSqliteDbPath());
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  return { sqlite, db };
}

const connection =
  globalForDb.__outreachosSqlite && globalForDb.__outreachosDb
    ? {
        sqlite: globalForDb.__outreachosSqlite,
        db: globalForDb.__outreachosDb,
      }
    : createConnection();

if (process.env.NODE_ENV !== "production") {
  globalForDb.__outreachosSqlite = connection.sqlite;
  globalForDb.__outreachosDb = connection.db;
}

export const sqlite = connection.sqlite;
export const db = connection.db;
