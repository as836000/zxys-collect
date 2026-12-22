-- 0014：首页按年份倒序（2026-12-22 Lin 定）+ 年份筛选
-- 部分索引只收能播子集，表达式与 src/index.js 的 YEAR_SQL 逐字一致，
-- 首页排序/按年筛选走索引取前 N 行，不扫全表（D1 省读）。
CREATE INDEX IF NOT EXISTS idx_items_playable_year ON items(
  (CASE WHEN substr(trim(year),1,2) IN ('19','20') AND substr(trim(year),3,2) GLOB '[0-9][0-9]' THEN CAST(substr(trim(year),1,4) AS INTEGER) ELSE 0 END) DESC,
  updated_at DESC, id DESC
) WHERE play_url <> '' AND COALESCE(check_status,'') <> 'dead' AND COALESCE(check_fails,0) = 0;
