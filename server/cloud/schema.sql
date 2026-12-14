CREATE TABLE IF NOT EXISTS impulse_users (
 id text PRIMARY KEY, username text NOT NULL UNIQUE CHECK(username=lower(username)),
 password_hash text NOT NULL, role text NOT NULL CHECK(role IN ('admin','member')),
 name text NOT NULL, email text, phone text NOT NULL DEFAULT '', birthday text NOT NULL DEFAULT '',
 bio text NOT NULL DEFAULT '', telegram_chat_id text UNIQUE, created_at bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS impulse_sessions (
 hash text PRIMARY KEY, user_id text NOT NULL REFERENCES impulse_users(id) ON DELETE CASCADE,
 csrf text NOT NULL, expires_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS impulse_sessions_expiry ON impulse_sessions(expires_at);
CREATE TABLE IF NOT EXISTS impulse_limits (key text PRIMARY KEY, attempts integer NOT NULL, expires_at bigint NOT NULL);
CREATE TABLE IF NOT EXISTS impulse_telegram_links (
 hash text PRIMARY KEY, user_id text NOT NULL UNIQUE REFERENCES impulse_users(id) ON DELETE CASCADE, expires_at bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS impulse_telegram_updates (id bigint PRIMARY KEY, created_at bigint NOT NULL);
CREATE TABLE IF NOT EXISTS impulse_outbox (
 id text PRIMARY KEY, chat_id text NOT NULL, text text NOT NULL,
 attempts integer NOT NULL DEFAULT 0, available_at bigint NOT NULL, created_at bigint NOT NULL,
 locked_until bigint NOT NULL DEFAULT 0, lease text
);
CREATE INDEX IF NOT EXISTS impulse_outbox_ready ON impulse_outbox(available_at,locked_until);
