import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { DATA_DIR } from '../config.js';
import type { Database, Row } from './port.js';

/**
 * Adaptador de SQLite del puerto `Database`: abre el archivo, crea el esquema y aplica las migraciones.
 * Es el único módulo que conoce el motor (node:sqlite, PRAGMA, AUTOINCREMENT, ALTER TABLE ADD COLUMN).
 * Para usar otro motor se escribe un adaptador nuevo con la misma interfaz (ver ADR-004).
 */
const db = new DatabaseSync(path.join(DATA_DIR, 'review.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS creators (
  id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, creator_id INTEGER NOT NULL REFERENCES creators(id), expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS login_tokens (
  token TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY, creator_id INTEGER NOT NULL REFERENCES creators(id), title TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'draft',            -- draft | active | completed | archived
  draft_due_at INTEGER,                           -- due date chosen before the first send
  v_expected_at INTEGER,                          -- "v2 expected" for the current work window
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rounds (
  id INTEGER PRIMARY KEY, review_id INTEGER NOT NULL REFERENCES reviews(id), number INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'open',             -- open | closed
  due_at INTEGER NOT NULL, opened_at INTEGER NOT NULL, closed_at INTEGER,
  close_reason TEXT,                              -- approver | lock
  reminded INTEGER NOT NULL DEFAULT 0,
  record_json TEXT
);
CREATE TABLE IF NOT EXISTS reviewers (
  id INTEGER PRIMARY KEY, review_id INTEGER NOT NULL REFERENCES reviews(id), name TEXT NOT NULL,
  contact TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'reviewer', -- reviewer | approver
  token TEXT UNIQUE NOT NULL, position INTEGER NOT NULL, removed_at INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS link_opens (
  id INTEGER PRIMARY KEY, reviewer_id INTEGER NOT NULL REFERENCES reviewers(id), at INTEGER NOT NULL, device TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reviewer_sends (
  id INTEGER PRIMARY KEY, reviewer_id INTEGER NOT NULL REFERENCES reviewers(id), round_id INTEGER NOT NULL REFERENCES rounds(id),
  sent_at INTEGER NOT NULL, count INTEGER NOT NULL, automatic INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY, review_id INTEGER NOT NULL REFERENCES reviews(id), title TEXT NOT NULL,
  position INTEGER NOT NULL, removed_at INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS versions (
  id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id), number INTEGER NOT NULL,
  kind TEXT NOT NULL,                             -- image | pdf
  file TEXT NOT NULL, display_file TEXT, original_name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
  width INTEGER NOT NULL, height INTEGER NOT NULL, page_count INTEGER NOT NULL DEFAULT 1,
  pages_json TEXT,                                -- [[w,h], ...] for PDFs, in PDF points
  cmyk INTEGER NOT NULL DEFAULT 0, has_alpha INTEGER NOT NULL DEFAULT 0,
  round_number INTEGER,                           -- round this version was sent in (null = not sent yet)
  kind_note TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id),
  reviewer_id INTEGER NOT NULL REFERENCES reviewers(id),
  version_id INTEGER NOT NULL REFERENCES versions(id), page INTEGER NOT NULL DEFAULT 1,
  round_number INTEGER NOT NULL, number INTEGER,  -- number assigned on save, permanent
  text TEXT NOT NULL DEFAULT '', marks_json TEXT NOT NULL DEFAULT '[]', box_json TEXT,
  general INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'draft',            -- draft | saved | sent
  status TEXT NOT NULL DEFAULT 'open',            -- open | done | fixed | not_yet | preferred_earlier | skipped | closed_approved | fix_list
  done_note TEXT, crop_file TEXT, history_note TEXT,
  visible_since INTEGER, edited INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, sent_at INTEGER
);
CREATE TABLE IF NOT EXISTS comment_events (
  id INTEGER PRIMARY KEY, comment_id INTEGER NOT NULL REFERENCES comments(id), at INTEGER NOT NULL,
  actor TEXT NOT NULL, event TEXT NOT NULL, round_number INTEGER
);
CREATE TABLE IF NOT EXISTS replies (
  id INTEGER PRIMARY KEY, comment_id INTEGER NOT NULL REFERENCES comments(id),
  author_kind TEXT NOT NULL, reviewer_id INTEGER REFERENCES reviewers(id),
  text TEXT NOT NULL, ask_kind TEXT, ask_reviewer_id INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY, comment_id INTEGER NOT NULL REFERENCES comments(id),
  asker_kind TEXT NOT NULL, asker_reviewer_id INTEGER, target_kind TEXT NOT NULL, target_reviewer_id INTEGER,
  created_at INTEGER NOT NULL, cleared_at INTEGER, reminded_at INTEGER
);
CREATE TABLE IF NOT EXISTS decisions (
  id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id), round_number INTEGER NOT NULL,
  reviewer_id INTEGER NOT NULL REFERENCES reviewers(id), decision TEXT NOT NULL, -- approve | small_fixes | changes | none
  reason TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS final_files (
  id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id), version_id INTEGER NOT NULL REFERENCES versions(id), created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY, review_id INTEGER, recipient_kind TEXT NOT NULL, recipient_id INTEGER NOT NULL,
  text TEXT NOT NULL, link TEXT, sends_message INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, read_at INTEGER
);
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY, channel TEXT NOT NULL, to_addr TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'logged', created_at INTEGER NOT NULL
);
`);

// Additive migrations for databases created by earlier builds.
/** Adds a column when missing; true when it was just added. */
function addColumn(table: string, column: string, def: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (cols.some((c) => c.name === column)) return false;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
  return true;
}
addColumn('items', 'last_number', 'INTEGER NOT NULL DEFAULT 0');
addColumn('comments', 'prev_status', 'TEXT');
addColumn('questions', 'delivered_at', 'INTEGER');
db.exec(`CREATE TABLE IF NOT EXISTS old_tokens (token TEXT PRIMARY KEY, reviewer_id INTEGER NOT NULL REFERENCES reviewers(id), replaced_at INTEGER NOT NULL)`);
// MCP (external agent): access tokens, and the creator's private history of agent actions.
db.exec(`
CREATE TABLE IF NOT EXISTS agent_tokens (
  id INTEGER PRIMARY KEY, creator_id INTEGER NOT NULL REFERENCES creators(id), name TEXT NOT NULL,
  token_hash TEXT UNIQUE NOT NULL, created_at INTEGER NOT NULL, last_used_at INTEGER, expires_at INTEGER, revoked_at INTEGER
);
CREATE TABLE IF NOT EXISTS agent_actions (
  id INTEGER PRIMARY KEY, creator_id INTEGER NOT NULL REFERENCES creators(id), token_id INTEGER NOT NULL REFERENCES agent_tokens(id),
  review_id INTEGER, tool TEXT NOT NULL, summary TEXT NOT NULL, at INTEGER NOT NULL
);`);
addColumn('replies', 'via_token_id', 'INTEGER');
addColumn('comment_events', 'via_token_id', 'INTEGER');
// Message delivery (server/src/delivery.ts)
db.exec(`CREATE TABLE IF NOT EXISTS creator_channels (
  creator_id INTEGER PRIMARY KEY REFERENCES creators(id), main TEXT NOT NULL DEFAULT 'email', backup TEXT,
  slack_webhook TEXT, discord_webhook TEXT, whatsapp TEXT, lang TEXT, updated_at INTEGER
)`);
addColumn('reviewers', 'backup_email', 'TEXT');
addColumn('reviewers', 'unsubscribed_at', 'INTEGER');
addColumn('reviewers', 'lang', 'TEXT');
addColumn('outbox', 'review_id', 'INTEGER');
addColumn('outbox', 'recipient_kind', 'TEXT');          // creator | reviewer | null (raw address, e.g. sign-in email)
addColumn('outbox', 'recipient_id', 'INTEGER');
addColumn('outbox', 'link', 'TEXT');
addColumn('outbox', 'attempts', 'INTEGER NOT NULL DEFAULT 0');
addColumn('outbox', 'main_channel', 'TEXT');
addColumn('outbox', 'backup_channel', 'TEXT');
addColumn('outbox', 'used_channel', 'TEXT');
addColumn('outbox', 'main_error', 'TEXT');
addColumn('outbox', 'error', 'TEXT');
addColumn('outbox', 'delivered_at', 'INTEGER');
addColumn('outbox', 'attempted_at', 'INTEGER');
addColumn('outbox', 'lang', 'TEXT');          // idioma en que se escribió el mensaje
addColumn('outbox', 'next_attempt_at', 'INTEGER');
db.exec(`CREATE INDEX IF NOT EXISTS outbox_status ON outbox(status, next_attempt_at);
CREATE INDEX IF NOT EXISTS outbox_recipient ON outbox(recipient_kind, recipient_id)`);

/* Lifecycle: delete/restore, grace, date requests, "Not you?", reopen. */
addColumn('reviews', 'deleted_at', 'INTEGER');
addColumn('reviews', 'prev_state', 'TEXT');
addColumn('reviews', 'purged_at', 'INTEGER');
addColumn('creators', 'deleted_at', 'INTEGER');
addColumn('creators', 'tz', 'TEXT');
addColumn('reviewers', 'tz', 'TEXT');
addColumn('rounds', 'grace_until', 'INTEGER');
addColumn('versions', 'text_state', "TEXT NOT NULL DEFAULT 'none'"); // none | pending | done | failed
addColumn('versions', 'tiles_state', "TEXT NOT NULL DEFAULT 'pending'"); // pending | done | failed (only images with a display copy)
addColumn('versions', 'tiles_base', 'TEXT');
// Versions uploaded before text recognition existed get it once.
db.exec("UPDATE versions SET text_state = 'pending' WHERE text_state = 'none'");
db.exec(`
CREATE TABLE IF NOT EXISTS graces (
  id INTEGER PRIMARY KEY, round_id INTEGER NOT NULL REFERENCES rounds(id), given_at INTEGER NOT NULL, until INTEGER NOT NULL,
  reviewer_ids TEXT NOT NULL, approver_decides INTEGER NOT NULL DEFAULT 0, ended_at INTEGER, end_reason TEXT
);
CREATE TABLE IF NOT EXISTS date_requests (
  id INTEGER PRIMARY KEY, review_id INTEGER NOT NULL REFERENCES reviews(id), round_id INTEGER NOT NULL REFERENCES rounds(id),
  kind TEXT NOT NULL,                              -- due | v_expected
  requester_kind TEXT NOT NULL, requester_reviewer_id INTEGER,
  current_at INTEGER NOT NULL, proposed_at INTEGER NOT NULL, reason TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending',           -- pending | accepted | declined | withdrawn | expired
  answer_reason TEXT, created_at INTEGER NOT NULL, answered_at INTEGER
);
CREATE TABLE IF NOT EXISTS clips (
  id INTEGER PRIMARY KEY, comment_id INTEGER,      -- NULL while its comment is discarded (kept for Undo)
  reviewer_id INTEGER NOT NULL REFERENCES reviewers(id),
  client_id TEXT, file TEXT NOT NULL, size INTEGER NOT NULL, duration_ms INTEGER NOT NULL,
  transcript TEXT, transcript_state TEXT NOT NULL DEFAULT 'pending', -- pending | done | failed
  language TEXT, created_at INTEGER NOT NULL, audio_deleted_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS clips_client ON clips(reviewer_id, client_id);
CREATE TABLE IF NOT EXISTS not_me (
  id INTEGER PRIMARY KEY, reviewer_id INTEGER NOT NULL REFERENCES reviewers(id), notification_id INTEGER,
  created_at INTEGER NOT NULL, undone_at INTEGER
);
`);

/* Notification kinds (the web picks banners by kind), completion time, "v2 expected" reminders, question bursts, per-item opens. */
addColumn('notifications', 'kind', 'TEXT');
addColumn('reviews', 'completed_at', 'INTEGER');
addColumn('rounds', 'v_reminded_for', 'INTEGER');          // "v2 expected" date the "soon" reminder was sent for (a moved date reminds again)
addColumn('rounds', 'v_missed_for', 'INTEGER');             // "v2 expected" date whose missed-date snapshot was recorded
// Question bursts: the in-app note is immediate (delivered_at), the message waits ~10 min to group a burst (messaged_at).
if (addColumn('questions', 'messaged_at', 'INTEGER')) {
  // Questions delivered by earlier builds were already messaged one by one.
  db.exec('UPDATE questions SET messaged_at = delivered_at WHERE delivered_at IS NOT NULL');
}
if (addColumn('questions', 'burst_id', 'INTEGER')) db.exec('UPDATE questions SET burst_id = id WHERE messaged_at IS NOT NULL');
db.exec(`CREATE TABLE IF NOT EXISTS item_views (
  reviewer_id INTEGER NOT NULL REFERENCES reviewers(id), item_id INTEGER NOT NULL REFERENCES items(id), version_id INTEGER NOT NULL,
  at INTEGER NOT NULL, PRIMARY KEY (reviewer_id, item_id, version_id)
)`);
db.exec("UPDATE reviews SET completed_at = updated_at WHERE state = 'completed' AND completed_at IS NULL");

function transaction<T>(fn: () => T): T {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export const sqlite: Database = {
  one: <T = Row>(sql: string, ...p: any[]) => db.prepare(sql).get(...p) as T | undefined,
  all: <T = Row>(sql: string, ...p: any[]) => db.prepare(sql).all(...p) as T[],
  run: (sql: string, ...p: any[]) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
  insert: (sql: string, ...p: any[]) => Number(db.prepare(sql).run(...p).lastInsertRowid),
  tables: () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name),
  columns: (table: string) => (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name),
  exec: (sql: string) => { db.exec(sql); },
  tx: transaction,
  /** Ejecuta `fn` sin comprobar claves foráneas (borrados masivos en orden libre). */
  withoutIntegrityChecks<T>(fn: () => T): T {
    db.exec('PRAGMA foreign_keys = OFF');
    try { return fn(); } finally { db.exec('PRAGMA foreign_keys = ON'); }
  },
};
