import { app } from 'electron';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

let database: Database.Database | null = null;

export function getDatabase() {
  if (!database) {
    const dbPath = path.join(app.getPath('userData'), 'cutaway.sqlite');
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });

    database = new Database(dbPath);
    database.pragma('foreign_keys = ON');
    database.pragma('journal_mode = WAL');
    migrate(database);
  }

  return database;
}

function migrate(db: Database.Database) {
  const currentVersion = db.pragma('user_version', { simple: true }) as number;

  if (currentVersion < 1) {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS projects (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          input_path TEXT NOT NULL,
          output_path TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          last_opened_at INTEGER,
          archived_at INTEGER
        );

        CREATE TABLE IF NOT EXISTS clips (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          file_name TEXT NOT NULL,
          input_path TEXT NOT NULL,
          duration REAL,
          file_size INTEGER NOT NULL,
          modified_at INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          trim_start REAL NOT NULL DEFAULT 0,
          trim_end REAL,
          output_path TEXT,
          error_message TEXT,
          reviewed_at INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
        );

        CREATE UNIQUE INDEX IF NOT EXISTS clips_project_input_path_idx
        ON clips(project_id, input_path);

        CREATE INDEX IF NOT EXISTS projects_last_opened_idx
        ON projects(last_opened_at DESC, updated_at DESC);

        PRAGMA user_version = 1;
      `);
    })();
  }

  if (currentVersion < 2) {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS media_items (
          id TEXT PRIMARY KEY,
          project_id TEXT,
          clip_id TEXT,
          kind TEXT NOT NULL,
          file_path TEXT NOT NULL,
          file_name TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          thumbnail_path TEXT,
          file_size INTEGER,
          width INTEGER,
          height INTEGER,
          duration REAL,
          source_time REAL,
          created_at INTEGER NOT NULL,
          deleted_at INTEGER,
          FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL,
          FOREIGN KEY (clip_id) REFERENCES clips(id) ON DELETE SET NULL
        );

        CREATE INDEX IF NOT EXISTS media_items_project_created_idx
        ON media_items(project_id, created_at DESC);

        CREATE INDEX IF NOT EXISTS media_items_created_idx
        ON media_items(created_at DESC);

        PRAGMA user_version = 2;
      `);
    })();
  }
}
