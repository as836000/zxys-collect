-- zxys-collect 初始化：采集源 + 目录条目 + 同步日志
-- 只存接口返回的元数据与地址字段，不存任何视频文件。

CREATE TABLE IF NOT EXISTS sources (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  api_url       TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'maccms',   -- maccms | generic
  enabled       INTEGER NOT NULL DEFAULT 1,
  next_page     INTEGER NOT NULL DEFAULT 1,
  page_size     INTEGER NOT NULL DEFAULT 20,
  last_sync_at  TEXT,
  last_status   TEXT,
  last_error    TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS items (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id      INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  source_vod_id  TEXT NOT NULL,                    -- 上游条目 ID（vod_id 原样）
  title          TEXT NOT NULL DEFAULT '',         -- vod_name
  sub_title      TEXT NOT NULL DEFAULT '',         -- vod_sub
  type_id        TEXT NOT NULL DEFAULT '',         -- 上游 type_id（上游没给时回退分类名）
  type_name      TEXT NOT NULL DEFAULT '',         -- type_name
  year           TEXT NOT NULL DEFAULT '',         -- vod_year
  area           TEXT NOT NULL DEFAULT '',         -- vod_area
  lang           TEXT NOT NULL DEFAULT '',         -- vod_lang
  pic            TEXT NOT NULL DEFAULT '',         -- vod_pic（或备选海报字段第一条）
  remarks        TEXT NOT NULL DEFAULT '',         -- vod_remarks
  content        TEXT NOT NULL DEFAULT '',         -- vod_content，入库时截断至 5000 字
  actor          TEXT NOT NULL DEFAULT '',         -- vod_actor
  director       TEXT NOT NULL DEFAULT '',         -- vod_director
  play_from      TEXT NOT NULL DEFAULT '',         -- vod_play_from 原样
  play_url       TEXT NOT NULL DEFAULT '',         -- vod_play_url 原样
  down_from      TEXT NOT NULL DEFAULT '',         -- vod_down_from 原样
  down_url       TEXT NOT NULL DEFAULT '',         -- vod_down_url 原样
  source_time    TEXT NOT NULL DEFAULT '',         -- vod_time 原样
  raw_json       TEXT NOT NULL DEFAULT '',         -- 上游条目原始 JSON（截断至 12000 字，便于对账）
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (source_id, source_vod_id)
);

CREATE INDEX IF NOT EXISTS idx_items_source ON items(source_id);
CREATE INDEX IF NOT EXISTS idx_items_title ON items(title);
CREATE INDEX IF NOT EXISTS idx_items_type ON items(type_name, type_id);
CREATE INDEX IF NOT EXISTS idx_items_year ON items(year);

CREATE TABLE IF NOT EXISTS sync_logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id   INTEGER NOT NULL,
  started_at  TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT,
  pages       INTEGER NOT NULL DEFAULT 0,
  fetched     INTEGER NOT NULL DEFAULT 0,
  upserted    INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL DEFAULT '',
  error       TEXT NOT NULL DEFAULT ''
);
