-- 0006：播放源检测（Cron 分批抽查 play_url 可达性，连续明确失败标 dead，首页过滤）
ALTER TABLE items ADD COLUMN check_status TEXT NOT NULL DEFAULT '';
ALTER TABLE items ADD COLUMN check_fails INTEGER NOT NULL DEFAULT 0;
ALTER TABLE items ADD COLUMN checked_at TEXT;
CREATE INDEX IF NOT EXISTS idx_items_check ON items(check_status, checked_at);
