// Drizzle schema for Conecta — a real social network backed by this database.
//
// users:    one row per real account created through the signup form.
// sessions: one row per login; the client holds the token and sends it with
//           every action, the server resolves it back to the user.
// posts:    posts written by real users, stored on the server. A post may
//           carry one photo or video the user uploaded; the bytes live in
//           blob storage and only the blob key + kind are kept on the row.
//           author_name/author_username freeze who posted it, so renaming
//           the profile later never renames old posts. The @username is
//           unique (only the display name may repeat).
// likes:    one row per (post, user) like.
// comments: comments written by real users on real posts.
// follows:  one row per (follower, following) pair.
// saved_posts: one row per (user, post) the user saved as a favorite.
// statuses: short text statuses that expire 24h after creation.
// notifications: one row per real event (like, comment, follow) aimed at a user.
// messages:     Direct messages between two real accounts. A message may be
//           text, one uploaded photo/video (bytes in blob storage), a post
//           or reel forwarded from the feed (shared_post_id), or a mix.

import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  passwordSalt: text("password_salt").notNull(),
  bio: text("bio"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const sessions = sqliteTable("sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  token: text("token").notNull().unique(),
  userId: integer("user_id").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
});

export const posts = sqliteTable("posts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  text: text("text").notNull(),
  mediaBlobKey: text("media_blob_key"),
  mediaType: text("media_type", { enum: ["image", "video"] }),
  authorName: text("author_name"),
  authorUsername: text("author_username"),
  kind: text("kind", { enum: ["post", "reel"] }).notNull().default("post"),
  filter: text("filter"),
  location: text("location"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const likes = sqliteTable("likes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  postId: integer("post_id").notNull(),
  userId: integer("user_id").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const comments = sqliteTable("comments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  postId: integer("post_id").notNull(),
  userId: integer("user_id").notNull(),
  text: text("text").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const follows = sqliteTable("follows", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  followerId: integer("follower_id").notNull(),
  followingId: integer("following_id").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const savedPosts = sqliteTable("saved_posts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  postId: integer("post_id").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const postMedia = sqliteTable("post_media", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  postId: integer("post_id").notNull(),
  blobKey: text("blob_key").notNull(),
  mediaType: text("media_type", { enum: ["image", "video"] }).notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  filter: text("filter"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const messages = sqliteTable("messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  senderId: integer("sender_id").notNull(),
  recipientId: integer("recipient_id").notNull(),
  text: text("text").notNull().default(""),
  mediaBlobKey: text("media_blob_key"),
  mediaType: text("media_type", { enum: ["image", "video"] }),
  sharedPostId: integer("shared_post_id"),
  read: integer("read", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const statuses = sqliteTable("statuses", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  text: text("text").notNull(),
  mediaBlobKey: text("media_blob_key"),
  mediaType: text("media_type", { enum: ["image", "video"] }),
  filter: text("filter"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
});

export const notifications = sqliteTable("notifications", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  actorId: integer("actor_id").notNull(),
  type: text("type", { enum: ["like", "comment", "follow"] }).notNull(),
  postId: integer("post_id"),
  text: text("text"),
  read: integer("read", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
