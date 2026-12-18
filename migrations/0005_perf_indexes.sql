-- 0005：列表性能索引（2026-12-18 线上 D1 过载 500 修复）
-- 列表按 updated_at 排序走索引；COUNT/分类走覆盖索引；网页卡按 updated_at 取最新；详情按 source_vod_id 查
CREATE INDEX IF NOT EXISTS idx_items_updated ON items(updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_items_type_title ON items(type_name, title);
CREATE INDEX IF NOT EXISTS idx_items_vod_id ON items(source_vod_id);
CREATE INDEX IF NOT EXISTS idx_web_items_updated ON web_items(updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_web_items_matched ON web_items(matched_source_id, matched_vod_id);
