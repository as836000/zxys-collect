-- 0004：网页资料与 MacCMS 条目的匹配关系（详情现搜找到可播条目后记下，下次直接出）
ALTER TABLE web_items ADD COLUMN matched_source_id INTEGER;
ALTER TABLE web_items ADD COLUMN matched_vod_id TEXT NOT NULL DEFAULT '';
ALTER TABLE web_items ADD COLUMN matched_at TEXT;
