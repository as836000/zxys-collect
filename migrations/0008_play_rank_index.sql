-- 0008：能播优先排序索引（dead/嫌疑排后，2026-12-18 量子整源 404 占搜索第一）
CREATE INDEX IF NOT EXISTS idx_items_play_rank ON items(check_status, check_fails, updated_at DESC, id DESC);
