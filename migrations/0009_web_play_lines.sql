-- 0009：网页源播放线路缓存（MacCMS 类网页源按需抓线路，存下来复用，不重复抓）
ALTER TABLE web_items ADD COLUMN play_from TEXT NOT NULL DEFAULT '';
ALTER TABLE web_items ADD COLUMN play_url TEXT NOT NULL DEFAULT '';
ALTER TABLE web_items ADD COLUMN play_fetched_at TEXT;
