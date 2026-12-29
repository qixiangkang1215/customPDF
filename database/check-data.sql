-- 在新的查询窗口执行。所有查询都明确指定 zhiyu_pdf，不依赖工具当前选中的库。
SELECT DATABASE() AS 当前选中的库, @@port AS MySQL端口,
       (SELECT COUNT(*) FROM zhiyu_pdf.users) AS 注册账号,
       (SELECT COUNT(*) FROM zhiyu_pdf.user_profiles) AS 个人资料,
       (SELECT COUNT(*) FROM zhiyu_pdf.user_preferences) AS 偏好设置,
       (SELECT COUNT(*) FROM zhiyu_pdf.user_sessions) AS 会话总数,
       (SELECT COUNT(*) FROM zhiyu_pdf.user_sessions WHERE expires_at > NOW()) AS 有效会话,
       (SELECT COUNT(*) FROM zhiyu_pdf.login_logs) AS 登录记录,
       (SELECT COUNT(*) FROM zhiyu_pdf.pdf_files) AS 文件记录,
       (SELECT COUNT(*) FROM zhiyu_pdf.pdf_drafts) AS 暂存草稿,
       (SELECT COUNT(*) FROM zhiyu_pdf.app_versions) AS 版本记录;

-- 会话在退出登录或改密后可能被删除。有效会话不代表客户端当前在线。
SELECT u.username AS 账号, p.nickname AS 昵称, u.created_at AS 注册时间,
       f.default_mode AS 默认模式, COALESCE(s.total, 0) AS 有效会话数,
       s.latest AS 最新有效会话创建时间
FROM zhiyu_pdf.users u
LEFT JOIN zhiyu_pdf.user_profiles p ON p.user_id = u.id
LEFT JOIN zhiyu_pdf.user_preferences f ON f.user_id = u.id
LEFT JOIN (
    SELECT user_id, COUNT(*) AS total, MAX(created_at) AS latest
    FROM zhiyu_pdf.user_sessions
    WHERE expires_at > NOW()
    GROUP BY user_id
) s ON s.user_id = u.id
ORDER BY u.created_at DESC;

SELECT version AS 版本号, published_at AS 发布时间
FROM zhiyu_pdf.app_versions
ORDER BY published_at DESC;

SELECT username AS 账号, login_at AS 登录时间, ip_address AS 来源IP,
       login_status AS 登录结果, source AS 来源, logout_at AS 结束时间, end_reason AS 结束原因
FROM zhiyu_pdf.login_logs ORDER BY login_at DESC, id DESC LIMIT 100;

SELECT u.username AS 账号, f.file_name AS 文件名, f.is_favorite AS 是否收藏,
       f.last_opened_at AS 最近打开, f.last_edited_at AS 最近编辑, f.edit_count AS 编辑次数
FROM zhiyu_pdf.pdf_files f JOIN zhiyu_pdf.users u ON f.user_id=u.id
ORDER BY f.last_opened_at DESC LIMIT 100;

SELECT u.username AS 账号, d.file_name AS 草稿名, d.current_page AS 编辑页,
       d.page_count AS 页数, d.size_bytes AS PDF字节数, d.saved_at AS 暂存时间
FROM zhiyu_pdf.pdf_drafts d JOIN zhiyu_pdf.users u ON d.user_id=u.id
ORDER BY d.saved_at DESC LIMIT 100;
