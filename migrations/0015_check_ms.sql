-- 探活延迟（毫秒）：详情/搜索线路按延迟排序最快在前（2026-12-27 提速换台）
ALTER TABLE items ADD COLUMN check_ms INTEGER;
