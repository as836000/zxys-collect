-- 0017：二字组触发器删旧行改走主键（2027-01 D1 审计发现）
-- item_grams 主键是 (gram, item_id)，原触发器 DELETE ... WHERE item_id = OLD.id 没有可用索引，
-- 每改一次片名/删一条条目都要全表扫 item_grams（1 万条目约 6 万行，实测改一次片名读 61679 行）。
-- 改为按旧片名算出旧二字组，逐个 (gram, item_id) 主键删除：读写行数与片名长度成正比，不随库变大。
-- 不加 item_id 索引（那会让每个二字组多写一行，写额度更紧）。搜索结果不变：旧行若有残留，搜索还有 instr 核对兜底。
DROP TRIGGER IF EXISTS trg_item_grams_au;
CREATE TRIGGER IF NOT EXISTS trg_item_grams_au AFTER UPDATE OF title, sub_title ON items
WHEN OLD.title IS NOT NEW.title OR OLD.sub_title IS NOT NEW.sub_title
BEGIN
  DELETE FROM item_grams WHERE item_id = OLD.id AND gram IN (
    WITH RECURSIVE s(t, i) AS (
      SELECT lower(coalesce(OLD.title,'') || ' ' || coalesce(OLD.sub_title,'')), 1
      UNION ALL SELECT t, i + 1 FROM s WHERE i < length(t) - 1
    )
    SELECT substr(t, i, 2) FROM s WHERE substr(t, i, 1) <> ' ' AND substr(t, i + 1, 1) <> ' '
  );
  INSERT OR IGNORE INTO item_grams(gram, item_id)
  WITH RECURSIVE s(t, i) AS (
    SELECT lower(coalesce(NEW.title,'') || ' ' || coalesce(NEW.sub_title,'')), 1
    UNION ALL SELECT t, i + 1 FROM s WHERE i < length(t) - 1
  )
  SELECT substr(t, i, 2), NEW.id FROM s
  WHERE substr(t, i, 1) <> ' ' AND substr(t, i + 1, 1) <> ' ';
END;
DROP TRIGGER IF EXISTS trg_item_grams_ad;
CREATE TRIGGER IF NOT EXISTS trg_item_grams_ad AFTER DELETE ON items BEGIN
  DELETE FROM item_grams WHERE item_id = OLD.id AND gram IN (
    WITH RECURSIVE s(t, i) AS (
      SELECT lower(coalesce(OLD.title,'') || ' ' || coalesce(OLD.sub_title,'')), 1
      UNION ALL SELECT t, i + 1 FROM s WHERE i < length(t) - 1
    )
    SELECT substr(t, i, 2) FROM s WHERE substr(t, i, 1) <> ' ' AND substr(t, i + 1, 1) <> ' '
  );
END;
