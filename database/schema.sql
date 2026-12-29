-- MySQL 8.0.16+. Creates the application schema only. No account or release data is imported.
CREATE DATABASE IF NOT EXISTS zhiyu_pdf
  CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

USE zhiyu_pdf;

CREATE TABLE IF NOT EXISTS users (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '与本机账号一致的 UUID',
  username VARCHAR(32) NOT NULL COMMENT '登录名，大小写不敏感',
  password_salt CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '16 字节随机盐的十六进制文本',
  password_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '32 字节 scrypt 结果的十六进制文本',
  password_scheme VARCHAR(40) CHARACTER SET ascii NOT NULL DEFAULT 'scrypt-v1' COMMENT 'v1 与 server/api.mjs 保持一致',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_username (username),
  CONSTRAINT chk_users_name CHECK (CHAR_LENGTH(TRIM(username)) >= 2),
  CONSTRAINT chk_users_salt CHECK (password_salt REGEXP '^[0-9a-fA-F]{32}$'),
  CONSTRAINT chk_users_hash CHECK (password_hash REGEXP '^[0-9a-fA-F]{64}$'),
  CONSTRAINT chk_users_enabled CHECK (enabled IN (0,1))
) ENGINE=InnoDB COMMENT='纸屿 PDF 登录账号';

CREATE TABLE IF NOT EXISTS user_profiles (
  user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  nickname VARCHAR(32) NOT NULL,
  email VARCHAR(128) NOT NULL DEFAULT '',
  phone VARCHAR(25) NOT NULL DEFAULT '',
  avatar_color TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '客户端头像色板序号',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  CONSTRAINT fk_profiles_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT chk_profiles_name CHECK (CHAR_LENGTH(TRIM(nickname)) > 0),
  CONSTRAINT chk_profiles_color CHECK (avatar_color BETWEEN 0 AND 4)
) ENGINE=InnoDB COMMENT='个人资料';

CREATE TABLE IF NOT EXISTS app_versions (
  version VARCHAR(26) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '三段数字版本号',
  notes TEXT NOT NULL COMMENT '更新说明',
  url VARCHAR(2048) NOT NULL DEFAULT '' COMMENT '可选的 HTTPS 下载页',
  published_at TIMESTAMP NULL DEFAULT NULL COMMENT '为空时为草稿',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (version),
  KEY idx_versions_published (published_at),
  CONSTRAINT chk_versions_format CHECK (version REGEXP '^[0-9]{1,8}[.][0-9]{1,8}[.][0-9]{1,8}$'),
  CONSTRAINT chk_versions_url CHECK (url = '' OR url LIKE 'https://%')
) ENGINE=InnoDB COMMENT='桌面客户端版本发布与更新提示';

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  default_mode ENUM('edit', 'parse') NOT NULL DEFAULT 'edit',
  remember_recent BOOLEAN NOT NULL DEFAULT TRUE,
  skipped_version VARCHAR(26) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL COMMENT '用户跳过的版本',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  KEY idx_preferences_version (skipped_version),
  CONSTRAINT fk_preferences_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_preferences_version FOREIGN KEY (skipped_version) REFERENCES app_versions (version) ON DELETE SET NULL,
  CONSTRAINT chk_preferences_recent CHECK (remember_recent IN (0,1))
) ENGINE=InnoDB COMMENT='用户偏好和跳过更新记录';

CREATE TABLE IF NOT EXISTS user_sessions (
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '会话令牌的 SHA-256 摘要，64 位小写十六进制',
  user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP NOT NULL,
  PRIMARY KEY (token_hash),
  CONSTRAINT chk_session_hash_hex CHECK (token_hash REGEXP '^[0-9a-f]{64}$'),
  KEY idx_sessions_user (user_id),
  KEY idx_sessions_expires (expires_at),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB COMMENT='API 登录会话';

CREATE TABLE IF NOT EXISTS login_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  username VARCHAR(32) NOT NULL,
  login_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ip_address VARCHAR(45) CHARACTER SET ascii NOT NULL,
  login_status ENUM('success','failed') NOT NULL,
  source ENUM('login','register') NOT NULL DEFAULT 'login',
  session_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL COMMENT '关联会话的十六进制摘要，会话结束后清空',
  logout_at TIMESTAMP(3) NULL,
  end_reason ENUM('logout','password_changed','expired') DEFAULT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_login_session (session_hash),
  CONSTRAINT chk_login_hash_hex CHECK (session_hash IS NULL OR session_hash REGEXP '^[0-9a-f]{64}$'),
  KEY idx_login_user (user_id,login_at,id),
  KEY idx_login_account (username,login_at),
  KEY idx_login_time (login_at)
) ENGINE=InnoDB COMMENT='登录审计，独立于会话的清理生命周期';

CREATE TABLE IF NOT EXISTS pdf_files (
  user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  file_id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '客户端生成的文件标识或内置示例 ID',
  file_name VARCHAR(255) NOT NULL,
  size_bytes BIGINT UNSIGNED NOT NULL,
  page_count INT UNSIGNED NOT NULL,
  last_opened_at TIMESTAMP(3) NULL,
  last_edited_at TIMESTAMP(3) NULL,
  edit_count INT UNSIGNED NOT NULL DEFAULT 0,
  is_favorite BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (user_id,file_id),
  KEY idx_pdf_recent (user_id,last_opened_at),
  KEY idx_pdf_edited (user_id,last_edited_at),
  KEY idx_pdf_favorite (user_id,is_favorite,last_opened_at),
  CONSTRAINT fk_pdf_owner FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT chk_pdf_pages CHECK (page_count > 0),
  CONSTRAINT chk_pdf_star CHECK (is_favorite IN (0,1))
) ENGINE=InnoDB COMMENT='按账号隔离的 PDF 文件记录，不存路径、正文或文件内容';

CREATE TABLE IF NOT EXISTS pdf_drafts (
  user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  draft_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  revision CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '用于并发检查和幂等重试',
  file_name VARCHAR(255) NOT NULL,
  page_count INT UNSIGNED NOT NULL,
  current_page INT UNSIGNED NOT NULL,
  size_bytes INT UNSIGNED NOT NULL,
    editor_state JSON NOT NULL COMMENT '加密编辑状态、格式版本、密钥标识、随机数与认证标签',
    pdf_data LONGBLOB NOT NULL COMMENT '与编辑状态一起认证的 PDF 密文',
  saved_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id,draft_id),
  KEY idx_draft_time (user_id,saved_at),
  CONSTRAINT fk_draft_owner FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT chk_draft_page CHECK (current_page BETWEEN 1 AND page_count),
  CONSTRAINT chk_draft_size CHECK (size_bytes=OCTET_LENGTH(pdf_data) AND size_bytes>0)
) ENGINE=InnoDB COMMENT='按账号隔离的完整 PDF 草稿';
