import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";

declare global {
  var studentDb: DatabaseSync | undefined;
  var studentDbSchemaVersion: number | undefined;
}

const SCHEMA_VERSION = 2;

export function db() {
  if (!globalThis.studentDb) {
    const databasePath = process.env.STUDENT_DB_PATH
      ? path.resolve(process.env.STUDENT_DB_PATH)
      : path.join(process.cwd(), "data", "student-os.sqlite");
    mkdirSync(path.dirname(databasePath), { recursive: true });
    globalThis.studentDb = new DatabaseSync(databasePath);
    globalThis.studentDb.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  }

  const database = globalThis.studentDb;
  // Next.js dev hot reload preserves globalThis.studentDb. Keep a separate schema
  // marker so newly loaded code can migrate that already-open connection once.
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
    // Upgrade SQLite files created by earlier local releases without losing accounts.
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
