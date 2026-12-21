-- 0007：分类归一（type_name 30+ 种杂分类 -> 大类 category，子类型保留在 type_name）
-- 存量一次性回填（约4000行写，在 D1 日写限额内）；新条目入库时代码自动归类
ALTER TABLE items ADD COLUMN category TEXT NOT NULL DEFAULT '';
UPDATE items SET category = CASE
  WHEN type_name LIKE '%AI漫剧%' THEN 'AI漫剧'
  WHEN type_name LIKE '%短剧%' THEN '短剧'
  WHEN type_name LIKE '%电影解说%' OR type_name LIKE '%解说%' THEN '电影解说'
  WHEN type_name IN ('足球','篮球','网球') OR type_name LIKE '%体育%' THEN '体育'
  WHEN type_name LIKE '%综艺%' THEN '综艺'
  WHEN type_name LIKE '%动漫%' OR type_name LIKE '%动画%' THEN '动漫'
  WHEN type_name LIKE '%记录%' OR type_name LIKE '%纪录%' THEN '纪录片'
  WHEN type_name LIKE '%预告%' THEN '其他'
  WHEN type_name LIKE '%片' OR type_name LIKE '%电影%' THEN '电影'
  WHEN type_name LIKE '%剧%' THEN '电视剧'
  ELSE '其他'
END;
CREATE INDEX IF NOT EXISTS idx_items_category ON items(category, updated_at DESC, id DESC);
