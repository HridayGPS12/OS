import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import postgres, { type Sql, type TransactionSql } from "postgres";
import path from "node:path";

declare global {
  var studentDb: DatabaseSync | undefined;
  var studentDbSchemaVersion: number | undefined;
  var studentPostgres: Sql | undefined;
}

const SCHEMA_VERSION = 3;
const POSTGRES_TABLES: Record<string, string> = {
  users: "os_users",
  sessions: "os_sessions",
  tasks: "os_tasks",
  ai_usage: "os_ai_usage",
  library_items: "os_library_items",
  email_verification_tokens: "os_email_verification_tokens",
  user_ai_limits: "os_user_ai_limits",
  auth_rate_limits: "os_auth_rate_limits",
};

export type DbResult<T = Record<string, unknown>> = { rows: T[]; rowCount: number };
export type DbSession = {
  query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<DbResult<T>>;
};
export type Db = DbSession & {
  transaction<T>(callback: (transaction: DbSession) => Promise<T>, immediate?: boolean): Promise<T>;
};

function sqliteDatabase() {
  if (!globalThis.studentDb) {
    const databasePath = process.env.STUDENT_DB_PATH
      ? path.resolve(process.env.STUDENT_DB_PATH)
      : path.join(process.cwd(), "data", "student-os.sqlite");
    mkdirSync(path.dirname(databasePath), { recursive: true });
    globalThis.studentDb = new DatabaseSync(databasePath);
    globalThis.studentDb.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  }

  const database = globalThis.studentDb;
  if (globalThis.studentDbSchemaVersion !== SCHEMA_VERSION) {
    database.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL, email_verified_at TEXT, role TEXT NOT NULL DEFAULT 'student',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL, subject TEXT NOT NULL DEFAULT 'General', due_date TEXT,
        priority TEXT NOT NULL DEFAULT 'Medium', completed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS tasks_owner_idx ON tasks(user_id, due_date);
      CREATE TABLE IF NOT EXISTS ai_usage (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        feature TEXT NOT NULL, input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0, provider TEXT NOT NULL DEFAULT 'gemini',
        model TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'complete',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS ai_usage_owner_idx ON ai_usage(user_id, created_at);
      CREATE TABLE IF NOT EXISTS library_items (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL, kind TEXT NOT NULL, content TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS library_owner_idx ON library_items(user_id, created_at);
      CREATE TABLE IF NOT EXISTS email_verification_tokens (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE, expires_at INTEGER NOT NULL, used_at TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS verification_owner_idx ON email_verification_tokens(user_id, created_at);
      CREATE TABLE IF NOT EXISTS user_ai_limits (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        daily_limit INTEGER CHECK(daily_limit IS NULL OR daily_limit BETWEEN 0 AND 1000),
        monthly_limit INTEGER CHECK(monthly_limit IS NULL OR monthly_limit BETWEEN 0 AND 100000),
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS auth_rate_limits (
        identifier_hash TEXT NOT NULL, action TEXT NOT NULL, attempts INTEGER NOT NULL,
        window_started INTEGER NOT NULL, PRIMARY KEY(identifier_hash, action)
      );
    `);
    const userColumns = database.prepare("PRAGMA table_info(users)").all() as { name: string }[];
    if (!userColumns.some((column) => column.name === "email_verified_at")) {
      database.exec("ALTER TABLE users ADD COLUMN email_verified_at TEXT;");
      database.exec("UPDATE users SET email_verified_at=created_at WHERE email_verified_at IS NULL;");
    }
    if (!userColumns.some((column) => column.name === "role")) database.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'student';");
    const usageColumns = database.prepare("PRAGMA table_info(ai_usage)").all() as { name: string }[];
    if (!usageColumns.some((column) => column.name === "provider")) database.exec("ALTER TABLE ai_usage ADD COLUMN provider TEXT NOT NULL DEFAULT 'gemini';");
    if (!usageColumns.some((column) => column.name === "model")) database.exec("ALTER TABLE ai_usage ADD COLUMN model TEXT NOT NULL DEFAULT ''; ");
    if (!usageColumns.some((column) => column.name === "status")) database.exec("ALTER TABLE ai_usage ADD COLUMN status TEXT NOT NULL DEFAULT 'complete';");
    database.exec("CREATE INDEX IF NOT EXISTS ai_usage_provider_idx ON ai_usage(provider, created_at);");
    globalThis.studentDbSchemaVersion = SCHEMA_VERSION;
  }
  return database;
}

function postgresDatabase() {
  if (globalThis.studentPostgres) return globalThis.studentPostgres;
  const connectionString = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!connectionString) {
    if (process.env.NODE_ENV === "production") throw new Error("Set DATABASE_URL to the Supabase transaction-pooler connection string.");
    throw new Error("PostgreSQL is not configured.");
  }
  globalThis.studentPostgres = postgres(connectionString, {
    max: 1,
    prepare: false,
    ssl: "require",
    connect_timeout: 10,
    idle_timeout: 20,
  });
  return globalThis.studentPostgres;
}

function postgresStatement(text: string) {
  let sql = text;
  for (const [table, replacement] of Object.entries(POSTGRES_TABLES)) {
    sql = sql.replace(new RegExp("\\b" + table + "\\b", "g"), replacement);
  }
  sql = sql
    .replace(/datetime\('now','-1 hour'\)/g, "now() - interval '1 hour'")
    .replace(/date\('now'\)/g, "CURRENT_DATE")
    .replace(/strftime\('%Y-%m',(\w+\.)?created_at\)=strftime\('%Y-%m','now'\)/g,
      (_match, prefix: string | undefined) => (prefix || "") + "created_at >= date_trunc('month', now())")
    .replace(/\bAS\s+([A-Za-z]+[A-Z][A-Za-z0-9_]*)\b/g, 'AS "$1"');
  let parameterIndex = 0;
  return sql.replace(/\?/g, () => "$" + (++parameterIndex));
}

function postgresSession(executor: Sql | TransactionSql): DbSession {
  return {
    async query<T = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<DbResult<T>> {
      const result = await executor.unsafe(postgresStatement(text), values as never[]);
      return { rows: result as unknown as T[], rowCount: result.count ?? result.length };
    },
  };
}

function sqliteSession(database: DatabaseSync): DbSession {
  return {
    async query<T = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<DbResult<T>> {
      const statement = database.prepare(text) as StatementSync;
      const normalized = values.map((value) => value === true ? 1 : value === false ? 0 : value) as SQLInputValue[];
      if (/^\s*(SELECT|WITH|PRAGMA)\b/i.test(text) || /\bRETURNING\b/i.test(text)) {
        const rows = statement.all(...normalized) as T[];
        return { rows, rowCount: rows.length };
      }
      const result = statement.run(...normalized);
      return { rows: [], rowCount: Number(result.changes) };
    },
  };
}

function sqliteDb(session: DbSession): Db {
  return {
    ...session,
    async transaction<T>(callback: (transaction: DbSession) => Promise<T>) {
      const database = sqliteDatabase();
      database.exec("BEGIN IMMEDIATE");
      try {
        const result = await callback(session);
        database.exec("COMMIT");
        return result;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

export function db(userId?: string): Db {
  const connectionString = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!connectionString) {
    if (process.env.NODE_ENV === "production") throw new Error("Set DATABASE_URL to the Supabase transaction-pooler connection string.");
    return sqliteDb(sqliteSession(sqliteDatabase()));
  }

  const sql = postgresDatabase();
  const queryInTransaction = <T>(callback: (session: DbSession) => Promise<T>) => sql.begin(async (transaction) => {
    if (userId) {
      await transaction`set local role authenticated`;
      await transaction`select set_config('request.jwt.claim.sub', ${userId}, true)`;
    }
    return callback(postgresSession(transaction));
  });
  const session: DbSession = {
    async query<T = Record<string, unknown>>(text: string, values: unknown[] = []) {
      if (userId) return queryInTransaction((transaction) => transaction.query<T>(text, values));
      return postgresSession(sql).query<T>(text, values);
    },
  };
  return {
    ...session,
    async transaction<T>(callback: (transaction: DbSession) => Promise<T>) {
      return queryInTransaction(callback);
    },
  };
}
