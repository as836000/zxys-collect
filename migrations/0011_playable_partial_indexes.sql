-- 0011：D1 止血（2026-12-19 闲时每小时仍读 6-13 万行）
-- 首页/分类列表只出能播条目：部分索引让排序+过滤只走能播子集，不扫全表
CREATE INDEX IF NOT EXISTS idx_items_playable_updated ON items(updated_at DESC, id DESC)
  WHERE play_url <> '' AND COALESCE(check_status,'') <> 'dead' AND COALESCE(check_fails,0) = 0;
CREATE INDEX IF NOT EXISTS idx_items_playable_category ON items(category, updated_at DESC, id DESC)
  WHERE play_url <> '' AND COALESCE(check_status,'') <> 'dead' AND COALESCE(check_fails,0) = 0;
