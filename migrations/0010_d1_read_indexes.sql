-- 0010：D1 省读索引（2026-12-19 cf3 读额度 75% 警告：LIKE 全表扫 + Cron 检测扫表）
-- 匹配/同名合并走 title 点查；播放检测走 checked_at 轮转；任务/日志清理走时间索引
CREATE INDEX IF NOT EXISTS idx_items_title ON items(title);
CREATE INDEX IF NOT EXISTS idx_web_items_title ON web_items(title);
CREATE INDEX IF NOT EXISTS idx_items_checked ON items(checked_at);
CREATE INDEX IF NOT EXISTS idx_items_check_fails ON items(check_fails, checked_at);
CREATE INDEX IF NOT EXISTS idx_collection_tasks_src ON collection_tasks(source_id, task_type, created_at);
CREATE INDEX IF NOT EXISTS idx_sync_logs_started ON sync_logs(started_at);
CREATE INDEX IF NOT EXISTS idx_collection_logs_created ON collection_logs(created_at);
