-- 0016：D1 降读（2026-12-28 Lin 批准加索引少扫表；昨日读 140% 干满）
-- 搜索原来 instr 子串全表扫 items（7927 行/次）+ COUNT 再扫一遍。
-- 二字组倒排索引：标题+副标题的全部二字组，搜索先按首个二字组走主键拿候选、再 instr 核对。
-- 存量分批回填（settings.item_grams_cursor 记进度，item_grams_ready=1 后搜索才切过来），
-- 触发器维护新增/改名/删除，成人过滤不动。
CREATE TABLE IF NOT EXISTS item_grams (
  gram TEXT NOT NULL,
  item_id INTEGER NOT NULL,
  PRIMARY KEY (gram, item_id)
) WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS trg_item_grams_ai AFTER INSERT ON items BEGIN
  INSERT OR IGNORE INTO item_grams(gram, item_id)
  WITH RECURSIVE s(t, i) AS (
    SELECT lower(coalesce(NEW.title,'') || ' ' || coalesce(NEW.sub_title,'')), 1
    UNION ALL SELECT t, i + 1 FROM s WHERE i < length(t) - 1
  )
  SELECT substr(t, i, 2), NEW.id FROM s
  WHERE substr(t, i, 1) <> ' ' AND substr(t, i + 1, 1) <> ' ';
END;
CREATE TRIGGER IF NOT EXISTS trg_item_grams_au AFTER UPDATE OF title, sub_title ON items
WHEN OLD.title IS NOT NEW.title OR OLD.sub_title IS NOT NEW.sub_title
BEGIN
  DELETE FROM item_grams WHERE item_id = OLD.id;
  INSERT OR IGNORE INTO item_grams(gram, item_id)
  WITH RECURSIVE s(t, i) AS (
    SELECT lower(coalesce(NEW.title,'') || ' ' || coalesce(NEW.sub_title,'')), 1
    UNION ALL SELECT t, i + 1 FROM s WHERE i < length(t) - 1
  )
  SELECT substr(t, i, 2), NEW.id FROM s
  WHERE substr(t, i, 1) <> ' ' AND substr(t, i + 1, 1) <> ' ';
END;
CREATE TRIGGER IF NOT EXISTS trg_item_grams_ad AFTER DELETE ON items BEGIN
  DELETE FROM item_grams WHERE item_id = OLD.id;
END;
