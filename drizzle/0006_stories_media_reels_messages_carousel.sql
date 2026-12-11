ALTER TABLE posts ADD COLUMN kind text NOT NULL DEFAULT 'post';
--> statement-breakpoint
ALTER TABLE posts ADD COLUMN filter text;
--> statement-breakpoint
ALTER TABLE posts ADD COLUMN location text;
--> statement-breakpoint
ALTER TABLE statuses ADD COLUMN media_blob_key text;
--> statement-breakpoint
ALTER TABLE statuses ADD COLUMN media_type text;
--> statement-breakpoint
ALTER TABLE statuses ADD COLUMN filter text;
--> statement-breakpoint
CREATE TABLE post_media (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  blob_key TEXT NOT NULL,
  media_type TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  filter TEXT,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX post_media_post_idx ON post_media (post_id, sort_order);
--> statement-breakpoint
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender_id INTEGER NOT NULL,
  recipient_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX messages_pair_idx ON messages (sender_id, recipient_id, id);
