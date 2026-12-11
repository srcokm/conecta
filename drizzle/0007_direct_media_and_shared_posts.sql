ALTER TABLE messages ADD COLUMN media_blob_key text;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN media_type text;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN shared_post_id integer;
