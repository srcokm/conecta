ALTER TABLE posts ADD COLUMN author_name text;
--> statement-breakpoint
ALTER TABLE posts ADD COLUMN author_username text;
--> statement-breakpoint
UPDATE posts
SET author_name = (SELECT name FROM users WHERE users.id = posts.user_id),
    author_username = (SELECT username FROM users WHERE users.id = posts.user_id)
WHERE author_name IS NULL OR author_username IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_unique ON users (lower(username));
