-- 仅供仍然使用 BINARY(32) 的旧库升级。先停止旧版 API，在 UTF-8 连接中执行一次。
-- 保留二进制字节直到 HEX 编码完成。MySQL DDL 会隐式提交，勿直接对原始字节做字符集转换。
USE zhiyu_pdf;
SET NAMES utf8mb4;

ALTER TABLE user_sessions MODIFY COLUMN token_hash VARBINARY(64) NOT NULL;
ALTER TABLE login_logs MODIFY COLUMN session_hash VARBINARY(64) DEFAULT NULL;

START TRANSACTION;
UPDATE user_sessions SET token_hash = LOWER(HEX(token_hash)) WHERE OCTET_LENGTH(token_hash) = 32;
UPDATE login_logs SET session_hash = LOWER(HEX(session_hash)) WHERE OCTET_LENGTH(session_hash) = 32;
COMMIT;

ALTER TABLE user_sessions
  MODIFY COLUMN token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '会话令牌的 SHA-256 摘要，64 位小写十六进制',
  ADD CONSTRAINT chk_session_hash_hex CHECK (token_hash REGEXP '^[0-9a-f]{64}$');
ALTER TABLE login_logs
  MODIFY COLUMN session_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL COMMENT '关联会话的十六进制摘要，会话结束后清空',
  ADD CONSTRAINT chk_login_hash_hex CHECK (session_hash IS NULL OR session_hash REGEXP '^[0-9a-f]{64}$');
