import { DatabaseSync } from 'node:sqlite';
import { paths } from './config.js';

// NOTE: Phase 7 จะย้ายไป Supabase PostgreSQL — เข้าถึงผ่านฟังก์ชันใน repo.ts เท่านั้น
// เพื่อให้สลับ storage layer ได้โดยไม่แตะ routes
export const db = new DatabaseSync(paths.db());
// ใช้ร่วมกันระหว่าง Web API และ Worker (คนละ process) จึงต้องมี busy_timeout และ foreign_keys ต่อ connection
db.exec('PRAGMA busy_timeout = 8000; PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');

export function migrate() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT 'local',
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      analysis_start REAL,
      analysis_end REAL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS videos (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      poster_name TEXT,
      mime TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      container TEXT,
      duration REAL NOT NULL,
      width INTEGER NOT NULL,
      height INTEGER NOT NULL,
      display_width INTEGER NOT NULL,
      display_height INTEGER NOT NULL,
      rotation INTEGER NOT NULL DEFAULT 0,
      orientation TEXT NOT NULL,
      fps REAL,
      fps_is_variable INTEGER NOT NULL DEFAULT 0,
      frame_count INTEGER,
      frame_count_is_estimate INTEGER NOT NULL DEFAULT 1,
      video_codec TEXT,
      audio_codec TEXT,
      has_audio INTEGER NOT NULL DEFAULT 0,
      bit_rate INTEGER,
      raw_probe TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS processing_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT,
      project_name TEXT,
      kind TEXT NOT NULL,
      status TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_events_created ON processing_events(created_at DESC);

    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      params TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'queued',
      progress REAL NOT NULL DEFAULT 0,
      message TEXT NOT NULL DEFAULT '',
      result TEXT,
      error TEXT,
      cancel_requested INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_jobs_project ON jobs(project_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS frames (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      idx INTEGER NOT NULL,
      ts REAL NOT NULL,
      width INTEGER,
      height INTEGER,
      UNIQUE(project_id, idx)
    );
    CREATE INDEX IF NOT EXISTS idx_frames_ts ON frames(project_id, ts);

    CREATE TABLE IF NOT EXISTS frame_set (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      mode TEXT NOT NULL,
      params TEXT NOT NULL,
      range_start REAL NOT NULL,
      range_end REAL NOT NULL,
      count INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scenes (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      idx INTEGER NOT NULL,
      start_ts REAL NOT NULL,
      end_ts REAL NOT NULL,
      transition TEXT NOT NULL DEFAULT 'cut',
      source TEXT NOT NULL DEFAULT 'auto',
      data TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_scenes_project ON scenes(project_id, idx);

    CREATE TABLE IF NOT EXISTS api_providers (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT 'local',
      name TEXT NOT NULL,
      kind TEXT NOT NULL,              -- ollama | openai_compat | gemini
      base_url TEXT NOT NULL,
      api_key_enc TEXT,
      model TEXT NOT NULL,
      tier TEXT NOT NULL DEFAULT 'free', -- local | free | paid  (ผู้ใช้ระบุเอง ระบบไม่รับรองว่าฟรี)
      enabled INTEGER NOT NULL DEFAULT 1,
      priority INTEGER NOT NULL DEFAULT 100,
      daily_limit INTEGER,
      minute_limit INTEGER,
      price_in REAL,                   -- USD ต่อ 1M input tokens (ผู้ใช้กรอกเอง)
      price_out REAL,
      last_test_at TEXT, last_test_ok INTEGER, last_test_msg TEXT,
      last_rate_info TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider_id TEXT,
      provider_name TEXT,
      project_id TEXT,
      purpose TEXT NOT NULL,
      model TEXT,
      input_tokens INTEGER,
      output_tokens INTEGER,
      ok INTEGER NOT NULL,
      cached INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_usage_provider ON api_usage(provider_id, created_at);

    CREATE TABLE IF NOT EXISTS ai_cache (
      key TEXT PRIMARY KEY,
      model TEXT,
      response TEXT NOT NULL,
      input_tokens INTEGER,
      output_tokens INTEGER,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS frame_analysis (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      frame_idx INTEGER NOT NULL,
      result TEXT NOT NULL,
      provider_name TEXT,
      model TEXT,
      cached INTEGER NOT NULL DEFAULT 0,
      reused_from INTEGER,
      created_at TEXT NOT NULL,
      PRIMARY KEY (project_id, frame_idx)
    );

    CREATE TABLE IF NOT EXISTS transcript_segments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      start_ts REAL NOT NULL,
      end_ts REAL NOT NULL,
      kind TEXT NOT NULL DEFAULT 'speech',   -- speech | music | sfx | ambient | silence
      speaker TEXT,
      text TEXT NOT NULL DEFAULT '',
      emotion TEXT,
      source TEXT NOT NULL DEFAULT 'asr',    -- asr | manual
      edited INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_tr_project ON transcript_segments(project_id, start_ts);

    CREATE TABLE IF NOT EXISTS prompt_elements (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      scene_id TEXT NOT NULL,
      elements TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_id, scene_id)
    );
    CREATE TABLE IF NOT EXISTS prompt_outputs (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      scene_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      prompt TEXT NOT NULL,
      negative TEXT NOT NULL DEFAULT '',
      extras TEXT NOT NULL DEFAULT '{}',
      text_edited INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'template',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_id, scene_id, platform)
    );
    CREATE TABLE IF NOT EXISTS prompt_improvements (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      scene_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      mode TEXT NOT NULL,
      original TEXT NOT NULL,
      improved TEXT,
      result TEXT NOT NULL DEFAULT '{}',
      provider TEXT, model TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pimp ON prompt_improvements(project_id, scene_id, platform, created_at);

    CREATE TABLE IF NOT EXISTS audio_analysis (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      engine TEXT NOT NULL,            -- local | api
      model TEXT,
      provider_name TEXT,
      language TEXT,
      range_start REAL NOT NULL,
      range_end REAL NOT NULL,
      speech_count INTEGER NOT NULL DEFAULT 0,
      partial INTEGER NOT NULL DEFAULT 0,
      note TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS entities (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,              -- character | object
      ref TEXT NOT NULL,               -- C1, C2 / O1, O2 (ใช้อ้างอิงใน prompt)
      name TEXT NOT NULL,
      data TEXT NOT NULL DEFAULT '{}',
      source TEXT NOT NULL DEFAULT 'ai',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(project_id, kind, ref)
    );
    CREATE TABLE IF NOT EXISTS entity_appearances (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      scene_id TEXT NOT NULL,
      data TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_app_entity ON entity_appearances(entity_id);
    CREATE INDEX IF NOT EXISTS idx_app_scene ON entity_appearances(project_id, scene_id);

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      user_agent TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS recreations (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      duration REAL NOT NULL,
      width INTEGER NOT NULL,
      height INTEGER NOT NULL,
      fps REAL,
      has_audio INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_rec_project ON recreations(project_id, created_at);
    CREATE TABLE IF NOT EXISTS recreation_checks (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      recreation_id TEXT NOT NULL REFERENCES recreations(id) ON DELETE CASCADE,
      params TEXT NOT NULL,
      result TEXT NOT NULL,
      overall REAL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chk_project ON recreation_checks(project_id, created_at);
  `);
  // คอลัมน์เพิ่มภายหลัง (ฐานข้อมูลเดิมที่สร้างก่อนหน้า)
  const cols = (db.prepare("PRAGMA table_info(jobs)").all() as any[]).map((c) => c.name);
  if (!cols.includes('time_limit_sec')) db.exec('ALTER TABLE jobs ADD COLUMN time_limit_sec INTEGER');
  if (!cols.includes('limit_tier')) db.exec('ALTER TABLE jobs ADD COLUMN limit_tier TEXT');
  const pcols = (db.prepare('PRAGMA table_info(api_providers)').all() as any[]).map((c) => c.name);
  if (!pcols.includes('audio_model')) db.exec('ALTER TABLE api_providers ADD COLUMN audio_model TEXT');
  for (const t of ['processing_events', 'api_usage', 'ai_cache']) {
    const c = (db.prepare(`PRAGMA table_info(${t})`).all() as any[]).map((r) => r.name);
    if (!c.includes('user_id')) db.exec(`ALTER TABLE ${t} ADD COLUMN user_id TEXT NOT NULL DEFAULT 'local'`);
  }
  db.exec(`CREATE INDEX IF NOT EXISTS idx_events_user ON processing_events(user_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_usage_user ON api_usage(user_id, id DESC);`);
  // ข้อมูลตั้งค่าเดิมที่ไม่มี prefix ผู้ใช้ (ก่อนมีระบบบัญชี) เป็นของผู้ใช้ 'local'
  db.exec(`UPDATE app_settings SET key = 'local|' || key WHERE instr(key, '|') = 0`);
  if (!cols.includes('timed_out')) db.exec('ALTER TABLE jobs ADD COLUMN timed_out INTEGER NOT NULL DEFAULT 0');
}
