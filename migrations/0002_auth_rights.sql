-- 0002：个人登录/订阅令牌/权利确认留痕
-- sources 增加权利确认时间（新增/改地址时由后台勾选写入，CSV 导入留痕）
ALTER TABLE sources ADD COLUMN rights_confirmed_at TEXT;

-- 设置键值表：订阅令牌只存 SHA-256 哈希（key=sub_token_hash），明文不落库
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 登录失败时间表：5 分钟内失败 >=5 次限流（按来源 IP）
CREATE TABLE IF NOT EXISTS login_attempts (
  ip TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip_ts ON login_attempts(ip, ts);
