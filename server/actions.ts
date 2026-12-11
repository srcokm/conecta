// Actions for Conecta — real accounts, real sessions, real posts.
//
// Auth model: signup stores the password as a PBKDF2 hash with a random
// per-user salt (never the plain password). Login verifies the hash and
// creates a session row with a random token; the client keeps that token
// and sends it with every action. Logout deletes the session row, so the
// token stops working immediately. Every other action resolves the token
// to a user first and refuses when there is no valid session.
//
// The network starts empty: no seed users, no seed posts. Everything in
// the database was created by a real person through these actions.

import {
defineAction,
z,
type ActionsModule,
type Ctx,
} from "./sdk-shim";
import { and, asc, desc, eq, inArray, or } from "drizzle-orm";
import * as schema from "./schema";

function getDb(ctx: Ctx) {
  return ctx.db<typeof schema>();
}
type Db = ReturnType<typeof getDb>;
type UserRow = typeof schema.users.$inferSelect;
type PostRow = typeof schema.posts.$inferSelect;

const SESSION_DAYS = 30;
const USERNAME_RE = /^[a-z0-9._]{3,20}$/;

// The @username is the one identity that can never repeat (the display
// name may). Normalize it the same way everywhere — trim, drop a leading
// "@" if the person typed one, lowercase — so @Aires and aires are the
// same account and can never both exist.
function normalizeUsername(input: string): string {
  return input.trim().replace(/^@+/, "").toLowerCase();
}

function normalizeDisplayName(input: string): string {
  return input.trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
}

// ---------- shared shapes ----------

const publicUserSchema = z.object({
  id: z.number(),
  name: z.string(),
  username: z.string(),
  bio: z.string().nullable(),
  created_at: z.string(),
});

const authorSchema = z.object({
  id: z.number(),
  name: z.string(),
  username: z.string(),
});

const commentViewSchema = z.object({
  id: z.number(),
  text: z.string(),
  created_at: z.string(),
  author: authorSchema,
});

const mediaItemSchema = z.object({
  url: z.string(),
  kind: z.enum(["image", "video"]),
  filter: z.string().nullable(),
});

const postViewSchema = z.object({
  id: z.number(),
  text: z.string(),
  kind: z.enum(["post", "reel"]),
  filter: z.string().nullable(),
  location: z.string().nullable(),
  mediaUrl: z.string().nullable(),
  mediaKind: z.enum(["image", "video"]).nullable(),
  mediaItems: z.array(mediaItemSchema),
  created_at: z.string(),
  author: authorSchema,
  likeCount: z.number(),
  likedByMe: z.boolean(),
  savedByMe: z.boolean(),
  comments: z.array(commentViewSchema),
});

const statusViewSchema = z.object({
  id: z.number(),
  text: z.string(),
  mediaUrl: z.string().nullable(),
  mediaKind: z.enum(["image", "video"]).nullable(),
  filter: z.string().nullable(),
  created_at: z.string(),
  expires_at: z.string(),
  author: authorSchema,
});

const notificationViewSchema = z.object({
  id: z.number(),
  type: z.enum(["like", "comment", "follow"]),
  text: z.string().nullable(),
  postId: z.number().nullable(),
  read: z.boolean(),
  created_at: z.string(),
  actor: authorSchema,
});

const authResponse = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), token: z.string(), user: publicUserSchema }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);
type AuthResponse = z.infer<typeof authResponse>;

const okResponse = z.object({ ok: z.literal(true) });
type OkResponse = z.infer<typeof okResponse>;

function publicUser(user: UserRow): z.infer<typeof publicUserSchema> {
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    bio: user.bio,
    created_at: user.createdAt.toISOString(),
  };
}

// ---------- password + token helpers (Web Crypto, server-side only) ----------

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

async function hashPassword(password: string, saltHex: string): Promise<string> {
  const pairs = saltHex.match(/.{2}/g) ?? [];
  const salt = new Uint8Array(pairs.map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 100_000, hash: "SHA-256" },
    key,
    256,
  );
  return toHex(new Uint8Array(bits));
}

function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------- session helpers ----------

async function createSession(db: Db, userId: number): Promise<string> {
  const token = randomHex(32);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await db.insert(schema.sessions).values({ token, userId, expiresAt });
  return token;
}

async function userForToken(db: Db, token: string): Promise<UserRow | null> {
  if (!token) return null;
  const [session] = await db
    .select()
    .from(schema.sessions)
    .where(eq(schema.sessions.token, token))
    .limit(1);
  if (!session) return null;
  if (session.expiresAt.getTime() < Date.now()) {
    await db.delete(schema.sessions).where(eq(schema.sessions.id, session.id));
    return null;
  }
  const [user] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, session.userId))
    .limit(1);
  return user ?? null;
}

async function requireUser(db: Db, token: string): Promise<UserRow> {
  const user = await userForToken(db, token);
  if (!user) throw new Error("Sua sessão expirou. Entre de novo para continuar.");
  return user;
}

// ---------- post views ----------

async function postViews(
  ctx: Ctx,
  db: Db,
  viewerId: number,
  postRows: PostRow[],
): Promise<z.infer<typeof postViewSchema>[]> {
  if (postRows.length === 0) return [];
  const postIds = postRows.map((p) => p.id);
  const likeRows = await db
    .select()
    .from(schema.likes)
    .where(inArray(schema.likes.postId, postIds));
  const saveRows = await db
    .select()
    .from(schema.savedPosts)
    .where(
      and(
        eq(schema.savedPosts.userId, viewerId),
        inArray(schema.savedPosts.postId, postIds),
      ),
    );
  const savedIds = new Set(saveRows.map((s) => s.postId));
  const commentRows = await db
    .select()
    .from(schema.comments)
    .where(inArray(schema.comments.postId, postIds))
    .orderBy(asc(schema.comments.id));

  // Only the people these posts actually need (post authors as the
  // fallback for pre-freeze rows, plus comment authors) — never the
  // whole users table.
  const neededUserIds = [
    ...new Set([
      ...postRows.map((p) => p.userId),
      ...commentRows.map((c) => c.userId),
    ]),
  ];
  const userRows =
    neededUserIds.length > 0
      ? await db
          .select()
          .from(schema.users)
          .where(inArray(schema.users.id, neededUserIds))
      : [];
  const userById = new Map(userRows.map((u) => [u.id, u]));
  const authorOf = (userId: number): z.infer<typeof authorSchema> => {
    const u = userById.get(userId);
    return u
      ? { id: u.id, name: u.name, username: u.username }
      : { id: userId, name: "Conta removida", username: "removida" };
  };

  const mediaRows = await db
    .select()
    .from(schema.postMedia)
    .where(inArray(schema.postMedia.postId, postIds))
    .orderBy(asc(schema.postMedia.sortOrder), asc(schema.postMedia.id));

  const views: z.infer<typeof postViewSchema>[] = [];
  for (const post of postRows) {
    const postLikes = likeRows.filter((l) => l.postId === post.id);
    const items: z.infer<typeof mediaItemSchema>[] = [];
    for (const m of mediaRows.filter((r) => r.postId === post.id)) {
      items.push({ url: await ctx.blobs.getUrl(m.blobKey), kind: m.mediaType, filter: m.filter });
    }
    if (items.length === 0 && post.mediaBlobKey && post.mediaType) {
      items.push({
        url: await ctx.blobs.getUrl(post.mediaBlobKey),
        kind: post.mediaType,
        filter: post.filter,
      });
    }
    views.push({
      id: post.id,
      text: post.text,
      kind: post.kind,
      filter: post.filter,
      location: post.location,
      mediaUrl: items[0]?.url ?? null,
      mediaKind: items[0]?.kind ?? null,
      mediaItems: items,
      created_at: post.createdAt.toISOString(),
      // Frozen at posting time: renaming the profile must not rename
      // old posts. Fall back to the live account only for rows that
      // predate the freeze columns.
      author: {
        id: post.userId,
        name: post.authorName ?? authorOf(post.userId).name,
        username: post.authorUsername ?? authorOf(post.userId).username,
      },
      likeCount: postLikes.length,
      likedByMe: postLikes.some((l) => l.userId === viewerId),
      savedByMe: savedIds.has(post.id),
      comments: commentRows
        .filter((c) => c.postId === post.id)
        .map((c) => ({
          id: c.id,
          text: c.text,
          created_at: c.createdAt.toISOString(),
          author: authorOf(c.userId),
        })),
    });
  }
  return views;
}

// ---------- Direct message views ----------
// A message can carry text, one uploaded photo/video, and/or a post or
// reel forwarded from the feed. The forwarded post is rendered from the
// live post row (frozen author name included); if that post was deleted
// since, sharedPost comes back null and the client shows it as gone.

const messageViewSchema = z.object({
  id: z.number(),
  text: z.string(),
  mine: z.boolean(),
  created_at: z.string(),
  mediaUrl: z.string().nullable(),
  mediaKind: z.enum(["image", "video"]).nullable(),
  sharedPostId: z.number().nullable(),
  sharedPost: postViewSchema.nullable(),
});

type MessageRow = typeof schema.messages.$inferSelect;

async function messageViews(
  ctx: Ctx,
  db: Db,
  viewerId: number,
  messageRows: MessageRow[],
): Promise<z.infer<typeof messageViewSchema>[]> {
  const sharedIds = [
    ...new Set(
      messageRows
        .map((m) => m.sharedPostId)
        .filter((id): id is number => id !== null),
    ),
  ];
  const sharedById = new Map<number, z.infer<typeof postViewSchema>>();
  if (sharedIds.length > 0) {
    const sharedRows = await db
      .select()
      .from(schema.posts)
      .where(inArray(schema.posts.id, sharedIds));
    for (const view of await postViews(ctx, db, viewerId, sharedRows)) {
      sharedById.set(view.id, view);
    }
  }
  const views: z.infer<typeof messageViewSchema>[] = [];
  for (const m of messageRows) {
    views.push({
      id: m.id,
      text: m.text,
      mine: m.senderId === viewerId,
      created_at: m.createdAt.toISOString(),
      mediaUrl: m.mediaBlobKey ? await ctx.blobs.getUrl(m.mediaBlobKey) : null,
      mediaKind: m.mediaType ?? null,
      sharedPostId: m.sharedPostId,
      sharedPost:
        m.sharedPostId !== null ? (sharedById.get(m.sharedPostId) ?? null) : null,
    });
  }
  return views;
}

function messagePreviewText(m: MessageRow): string {
  if (m.text.trim()) return m.text;
  if (m.sharedPostId !== null) return "Publicação compartilhada";
  if (m.mediaType === "image") return "Foto";
  if (m.mediaType === "video") return "Vídeo";
  return "";
}

async function notify(
  db: Db,
  args: {
    userId: number;
    actorId: number;
    type: "like" | "comment" | "follow";
    postId?: number;
    text?: string;
  },
): Promise<void> {
  if (args.userId === args.actorId) return;
  await db.insert(schema.notifications).values({
    userId: args.userId,
    actorId: args.actorId,
    type: args.type,
    postId: args.postId ?? null,
    text: args.text ?? null,
  });
}

async function followCounts(db: Db, userId: number) {
  const followerRows = await db
    .select()
    .from(schema.follows)
    .where(eq(schema.follows.followingId, userId));
  const followingRows = await db
    .select()
    .from(schema.follows)
    .where(eq(schema.follows.followerId, userId));
  return { followers: followerRows.length, following: followingRows.length };
}

async function isFollowing(db: Db, followerId: number, followingId: number): Promise<boolean> {
  const [row] = await db
    .select()
    .from(schema.follows)
    .where(
      and(
        eq(schema.follows.followerId, followerId),
        eq(schema.follows.followingId, followingId),
      ),
    )
    .limit(1);
  return !!row;
}

// ---------- post media helpers ----------

const MEDIA_TYPES: Record<string, { kind: "image" | "video"; ext: string }> = {
  "image/jpeg": { kind: "image", ext: "jpg" },
  "image/png": { kind: "image", ext: "png" },
  "image/webp": { kind: "image", ext: "webp" },
  "image/gif": { kind: "image", ext: "gif" },
  "video/mp4": { kind: "video", ext: "mp4" },
  "video/webm": { kind: "video", ext: "webm" },
  "video/quicktime": { kind: "video", ext: "mov" },
};
const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

function decodeBase64(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const mediaInputSchema = z.object({
  dataBase64: z.string().min(1).max(36_000_000),
  mimeType: z.string().min(1).max(100),
});

async function storeMedia(
  ctx: Ctx,
  userId: number,
  folder: string,
  media: z.infer<typeof mediaInputSchema>,
): Promise<{ blobKey: string; kind: "image" | "video" }> {
  const meta = MEDIA_TYPES[media.mimeType];
  if (!meta) {
    throw new Error(
      "Esse formato não é suportado. Use uma foto JPG, PNG, WEBP ou GIF, ou um vídeo MP4, WEBM ou MOV.",
    );
  }
  let bytes: Uint8Array;
  try {
    bytes = decodeBase64(media.dataBase64);
  } catch {
    throw new Error("Não deu para ler esse arquivo. Tente outro.");
  }
  if (bytes.length === 0) throw new Error("Esse arquivo está vazio. Tente outro.");
  if (bytes.length > MAX_MEDIA_BYTES) {
    throw new Error("Esse arquivo é grande demais (máximo de 25 MB). Tente um menor.");
  }
  const blobKey = `${folder}/${userId}/${randomHex(16)}.${meta.ext}`;
  await ctx.blobs.put(blobKey, bytes, { contentType: media.mimeType });
  return { blobKey, kind: meta.kind };
}

// ---------- actions ----------

export const Actions = {
  register: defineAction({
    description:
      "Creates a real Conecta account with name, username and password, and starts a session. Returns an error string when the username is taken or invalid.",
    request: z.object({
      name: z.string().trim().min(1, "Digite seu nome.").max(60),
      username: z.string().trim().min(3).max(20),
      password: z.string().min(6, "A senha precisa de pelo menos 6 caracteres.").max(72),
    }),
    response: authResponse,
    async handler(ctx, args): Promise<AuthResponse> {
      const db = ctx.db<typeof schema>();
      const username = normalizeUsername(args.username);
      if (!USERNAME_RE.test(username)) {
        return {
          ok: false,
          error:
            "O usuário precisa de 3 a 20 caracteres, só letras minúsculas, números, ponto ou _.",
        };
      }
      const [existing] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.username, username))
        .limit(1);
      if (existing) {
        return {
          ok: false,
          error: `O @${username} já existe. O @ não pode repetir — escolha outro. Só o nome de exibição pode repetir.`,
        };
      }
      const salt = randomHex(16);
      const passwordHash = await hashPassword(args.password, salt);
      const [user] = await db
        .insert(schema.users)
        .values({ name: args.name, username, passwordHash, passwordSalt: salt })
        .returning();
      if (!user) return { ok: false, error: "Não deu para criar a conta. Tente de novo." };
      const token = await createSession(db, user.id);
      ctx.invalidateQueries();
      return { ok: true, token, user: publicUser(user) };
    },
  }),

  checkIdentity: defineAction({
    description:
      "Checks, while someone types on the signup or edit-profile form, whether a @username is already taken (it can never repeat) and whether the display name is already used by another account (allowed, but worth warning about).",
    request: z.object({
      name: z.string().trim().max(60).default(""),
      username: z.string().trim().max(24).default(""),
      token: z.string().default(""),
    }),
    response: z.object({
      usernameValid: z.boolean(),
      usernameTaken: z.boolean(),
      nameTaken: z.boolean(),
      nameCount: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const viewer = args.token ? await userForToken(db, args.token) : null;
      const username = normalizeUsername(args.username);
      const name = normalizeDisplayName(args.name);
      const userRows = await db.select().from(schema.users);
      const others = userRows.filter((u) => u.id !== viewer?.id);
      const nameMatches = name
        ? others.filter((u) => normalizeDisplayName(u.name) === name)
        : [];
      return {
        usernameValid: USERNAME_RE.test(username),
        usernameTaken:
          username.length > 0 &&
          others.some((u) => normalizeUsername(u.username) === username),
        nameTaken: nameMatches.length > 0,
        nameCount: nameMatches.length,
      };
    },
  }),

  login: defineAction({
    description:
      "Signs in with username and password and starts a session. Returns an error string when the credentials do not match any account.",
    request: z.object({
      username: z.string().trim().min(1).max(20),
      password: z.string().min(1).max(72),
    }),
    response: authResponse,
    async handler(ctx, args): Promise<AuthResponse> {
      const db = ctx.db<typeof schema>();
      const username = normalizeUsername(args.username);
      const [user] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.username, username))
        .limit(1);
      if (!user) return { ok: false, error: "Usuário ou senha incorretos." };
      const hash = await hashPassword(args.password, user.passwordSalt);
      if (!sameHex(hash, user.passwordHash)) {
        return { ok: false, error: "Usuário ou senha incorretos." };
      }
      const token = await createSession(db, user.id);
      return { ok: true, token, user: publicUser(user) };
    },
  }),

  logout: defineAction({
    description: "Ends the session for the given token; the token stops working right away.",
    request: z.object({ token: z.string().min(1) }),
    response: okResponse,
    async handler(ctx, args): Promise<OkResponse> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.sessions).where(eq(schema.sessions.token, args.token));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  me: defineAction({
    description: "Returns the account behind the session token, or null when signed out.",
    request: z.object({ token: z.string() }),
    response: z.object({ user: publicUserSchema.nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await userForToken(db, args.token);
      return { user: user ? publicUser(user) : null };
    },
  }),

  getFeed: defineAction({
    description:
      "Returns the signed-in user, every real post on the network (newest first, with likes and comments), and how many real accounts exist.",
    request: z.object({ token: z.string() }),
    response: z.object({
      user: publicUserSchema,
      posts: z.array(postViewSchema),
      userCount: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const viewer = await requireUser(db, args.token);
      const postRows = await db
        .select()
        .from(schema.posts)
        .where(eq(schema.posts.kind, "post"))
        .orderBy(desc(schema.posts.id))
        .limit(200);
      const userRows = await db.select({ id: schema.users.id }).from(schema.users);
      return {
        user: publicUser(viewer),
        posts: await postViews(ctx, db, viewer.id, postRows),
        userCount: userRows.length,
      };
    },
  }),

  createPost: defineAction({
    description:
      "Publishes a post or short video (reel) as the signed-in user, with caption, optional location, CSS filter name and one or more real photos/videos uploaded from the gallery (carousel when several). Media bytes are stored as blobs.",
    request: z.object({
      token: z.string(),
      text: z.string().trim().max(500).default(""),
      kind: z.enum(["post", "reel"]).default("post"),
      filter: z.string().trim().max(30).nullable().default(null),
      location: z.string().trim().max(80).nullable().default(null),
      media: mediaInputSchema.optional(),
      mediaItems: z.array(mediaInputSchema).max(10).default([]),
    }),
    response: z.object({ post: postViewSchema }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const viewer = await requireUser(db, args.token);
      const text = args.text.trim();
      const inputs = args.mediaItems.length > 0 ? args.mediaItems : args.media ? [args.media] : [];
      if (!text && inputs.length === 0) {
        throw new Error("Escreva alguma coisa ou escolha uma foto ou vídeo para publicar.");
      }
      if (args.kind === "reel" && inputs.length === 0) {
        throw new Error("Escolha um vídeo para o vídeo curto.");
      }
      const stored: { blobKey: string; kind: "image" | "video" }[] = [];
      try {
        for (const input of inputs) {
          stored.push(await storeMedia(ctx, viewer.id, "posts", input));
        }
      } catch (e) {
        for (const item of stored) await ctx.blobs.delete(item.blobKey).catch(() => {});
        throw e;
      }
      if (args.kind === "reel" && stored[0]?.kind !== "video") {
        for (const item of stored) await ctx.blobs.delete(item.blobKey).catch(() => {});
        throw new Error("Vídeo curto precisa ser um vídeo. Escolha um vídeo da galeria.");
      }
      const first = stored[0];
      const [post] = await db
        .insert(schema.posts)
        .values({
          userId: viewer.id,
          text,
          kind: args.kind,
          filter: args.filter,
          location: args.location ? args.location : null,
          mediaBlobKey: first?.blobKey ?? null,
          mediaType: first?.kind ?? null,
          authorName: viewer.name,
          authorUsername: viewer.username,
        })
        .returning();
      if (!post) {
        for (const item of stored) await ctx.blobs.delete(item.blobKey).catch(() => {});
        throw new Error("Não deu para publicar. Tente de novo.");
      }
      for (let i = 0; i < stored.length; i++) {
        const item = stored[i];
        if (!item) continue;
        await db.insert(schema.postMedia).values({
          postId: post.id,
          blobKey: item.blobKey,
          mediaType: item.kind,
          sortOrder: i,
          filter: args.filter,
        });
      }
      ctx.invalidateQueries();
      const [view] = await postViews(ctx, db, viewer.id, [post]);
      if (!view) throw new Error("Não deu para publicar. Tente de novo.");
      return { post: view };
    },
  }),

  deletePost: defineAction({
    description: "Deletes one of the signed-in user's own posts, with its likes and comments.",
    request: z.object({ token: z.string(), postId: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<OkResponse> {
      const db = ctx.db<typeof schema>();
      const viewer = await requireUser(db, args.token);
      const [post] = await db
        .select()
        .from(schema.posts)
        .where(eq(schema.posts.id, args.postId))
        .limit(1);
      if (!post) throw new Error("Esse post não existe mais.");
      if (post.userId !== viewer.id) throw new Error("Você só pode excluir os seus posts.");
      const mediaRows = await db
        .select()
        .from(schema.postMedia)
        .where(eq(schema.postMedia.postId, post.id));
      await db.batch([
        db.delete(schema.likes).where(eq(schema.likes.postId, post.id)),
        db.delete(schema.comments).where(eq(schema.comments.postId, post.id)),
        db.delete(schema.savedPosts).where(eq(schema.savedPosts.postId, post.id)),
        db.delete(schema.postMedia).where(eq(schema.postMedia.postId, post.id)),
        db.delete(schema.posts).where(eq(schema.posts.id, post.id)),
      ]);
      for (const m of mediaRows) await ctx.blobs.delete(m.blobKey).catch(() => {});
      if (post.mediaBlobKey && !mediaRows.some((m) => m.blobKey === post.mediaBlobKey)) {
        await ctx.blobs.delete(post.mediaBlobKey).catch(() => {});
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  toggleLike: defineAction({
    description: "Likes a post as the signed-in user, or removes the like if it was already liked.",
    request: z.object({ token: z.string(), postId: z.number().int().positive() }),
    response: z.object({ liked: z.boolean(), likeCount: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const viewer = await requireUser(db, args.token);
      const [post] = await db
        .select()
        .from(schema.posts)
        .where(eq(schema.posts.id, args.postId))
        .limit(1);
      if (!post) throw new Error("Esse post não existe mais.");
      const [existing] = await db
        .select()
        .from(schema.likes)
        .where(
          and(eq(schema.likes.postId, post.id), eq(schema.likes.userId, viewer.id)),
        )
        .limit(1);
      if (existing) {
        await db.delete(schema.likes).where(eq(schema.likes.id, existing.id));
      } else {
        await db.insert(schema.likes).values({ postId: post.id, userId: viewer.id });
        await notify(db, { userId: post.userId, actorId: viewer.id, type: "like", postId: post.id });
      }
      const all = await db
        .select()
        .from(schema.likes)
        .where(eq(schema.likes.postId, post.id));
      ctx.invalidateQueries();
      return { liked: !existing, likeCount: all.length };
    },
  }),

  addComment: defineAction({
    description: "Adds a comment by the signed-in user to a post and saves it on the server.",
    request: z.object({
      token: z.string(),
      postId: z.number().int().positive(),
      text: z.string().trim().min(1, "Escreva alguma coisa para comentar.").max(300),
    }),
    response: z.object({ comment: commentViewSchema }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const viewer = await requireUser(db, args.token);
      const [post] = await db
        .select()
        .from(schema.posts)
        .where(eq(schema.posts.id, args.postId))
        .limit(1);
      if (!post) throw new Error("Esse post não existe mais.");
      const [comment] = await db
        .insert(schema.comments)
        .values({ postId: post.id, userId: viewer.id, text: args.text })
        .returning();
      if (!comment) throw new Error("Não deu para comentar. Tente de novo.");
      await notify(db, {
        userId: post.userId,
        actorId: viewer.id,
        type: "comment",
        postId: post.id,
        text: args.text,
      });
      ctx.invalidateQueries();
      return {
        comment: {
          id: comment.id,
          text: comment.text,
          created_at: comment.createdAt.toISOString(),
          author: { id: viewer.id, name: viewer.name, username: viewer.username },
        },
      };
    },
  }),

  deleteComment: defineAction({
    description: "Deletes one of the signed-in user's own comments.",
    request: z.object({ token: z.string(), commentId: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<OkResponse> {
      const db = ctx.db<typeof schema>();
      const viewer = await requireUser(db, args.token);
      const [comment] = await db
        .select()
        .from(schema.comments)
        .where(eq(schema.comments.id, args.commentId))
        .limit(1);
      if (!comment) throw new Error("Esse comentário não existe mais.");
      if (comment.userId !== viewer.id) {
        throw new Error("Você só pode excluir os seus comentários.");
      }
      await db.delete(schema.comments).where(eq(schema.comments.id, comment.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  listUsers: defineAction({
    description:
      "Lists every real account on the network (newest first) with each person's post count. Only accounts people actually created appear here.",
    request: z.object({ token: z.string() }),
    response: z.object({
      users: z.array(
        publicUserSchema.extend({
          postCount: z.number(),
          followerCount: z.number(),
          followedByMe: z.boolean(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const viewer = await requireUser(db, args.token);
      const userRows = await db
        .select()
        .from(schema.users)
        .orderBy(desc(schema.users.id))
        .limit(200);
      const postRows = await db.select({ userId: schema.posts.userId }).from(schema.posts);
      const followRows = await db.select().from(schema.follows);
      return {
        users: userRows.map((u) => ({
          ...publicUser(u),
          postCount: postRows.filter((p) => p.userId === u.id).length,
          followerCount: followRows.filter((f) => f.followingId === u.id).length,
          followedByMe: followRows.some(
            (f) => f.followerId === viewer.id && f.followingId === u.id,
          ),
        })),
      };
    },
  }),

  getProfile: defineAction({
    description:
      "Returns one real person's profile and their posts (newest first). Throws when no account has that username.",
    request: z.object({ token: z.string(), username: z.string().min(1).max(20) }),
    response: z.object({
      profile: publicUserSchema,
      isMe: z.boolean(),
      followerCount: z.number(),
      followingCount: z.number(),
      followedByMe: z.boolean(),
      posts: z.array(postViewSchema),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const viewer = await requireUser(db, args.token);
      const [target] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.username, normalizeUsername(args.username)))
        .limit(1);
      if (!target) throw new Error("Essa pessoa não existe na Conecta.");
      const postRows = await db
        .select()
        .from(schema.posts)
        .where(eq(schema.posts.userId, target.id))
        .orderBy(desc(schema.posts.id))
        .limit(200);
      const counts = await followCounts(db, target.id);
      return {
        profile: publicUser(target),
        isMe: target.id === viewer.id,
        followerCount: counts.followers,
        followingCount: counts.following,
        followedByMe:
          target.id === viewer.id ? false : await isFollowing(db, viewer.id, target.id),
        posts: await postViews(ctx, db, viewer.id, postRows),
      };
    },
  }),

  updateProfile: defineAction({
    description: "Updates the signed-in user's display name and bio.",
    request: z.object({
      token: z.string(),
      name: z.string().trim().min(1, "Digite seu nome.").max(60),
      bio: z.string().trim().max(160),
    }),
    response: z.object({ user: publicUserSchema }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const viewer = await requireUser(db, args.token);
      const [updated] = await db
        .update(schema.users)
        .set({ name: args.name, bio: args.bio ? args.bio : null })
        .where(eq(schema.users.id, viewer.id))
        .returning();
      if (!updated) throw new Error("Não deu para salvar. Tente de novo.");
      ctx.invalidateQueries();
      return { user: publicUser(updated) };
    },
  }),

  toggleFollow: defineAction({
    description:
      "Follows a real account as the signed-in user, or unfollows it if already followed. Notifies the followed person.",
    request: z.object({ token: z.string(), username: z.string().min(1).max(20) }),
    response: z.object({
      following: z.boolean(),
      followerCount: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const viewer = await requireUser(db, args.token);
      const [target] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.username, normalizeUsername(args.username)))
        .limit(1);
      if (!target) throw new Error("Essa pessoa não existe na Conecta.");
      if (target.id === viewer.id) throw new Error("Você não pode seguir a si mesmo.");
      const [existing] = await db
        .select()
        .from(schema.follows)
        .where(
          and(
            eq(schema.follows.followerId, viewer.id),
            eq(schema.follows.followingId, target.id),
          ),
        )
        .limit(1);
      if (existing) {
        await db.delete(schema.follows).where(eq(schema.follows.id, existing.id));
      } else {
        await db.insert(schema.follows).values({
          followerId: viewer.id,
          followingId: target.id,
        });
        await notify(db, { userId: target.id, actorId: viewer.id, type: "follow" });
      }
      const counts = await followCounts(db, target.id);
      ctx.invalidateQueries();
      return { following: !existing, followerCount: counts.followers };
    },
  }),

  toggleSave: defineAction({
    description:
      "Saves a post to the signed-in user's favorites, or removes it if already saved.",
    request: z.object({ token: z.string(), postId: z.number().int().positive() }),
    response: z.object({ saved: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const viewer = await requireUser(db, args.token);
      const [post] = await db
        .select()
        .from(schema.posts)
        .where(eq(schema.posts.id, args.postId))
        .limit(1);
      if (!post) throw new Error("Esse post não existe mais.");
      const [existing] = await db
        .select()
        .from(schema.savedPosts)
        .where(
          and(
            eq(schema.savedPosts.userId, viewer.id),
            eq(schema.savedPosts.postId, post.id),
          ),
        )
        .limit(1);
      if (existing) {
        await db.delete(schema.savedPosts).where(eq(schema.savedPosts.id, existing.id));
      } else {
        await db.insert(schema.savedPosts).values({ userId: viewer.id, postId: post.id });
      }
      ctx.invalidateQueries();
      return { saved: !existing };
    },
  }),

  getSaved: defineAction({
    description:
      "Returns the posts the signed-in user saved as favorites, most recently saved first.",
    request: z.object({ token: z.string() }),
    response: z.object({ posts: z.array(postViewSchema) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const viewer = await requireUser(db, args.token);
      const saveRows = await db
        .select()
        .from(schema.savedPosts)
        .where(eq(schema.savedPosts.userId, viewer.id))
        .orderBy(desc(schema.savedPosts.id));
      if (saveRows.length === 0) return { posts: [] };
      const postRows = await db
        .select()
        .from(schema.posts)
        .where(inArray(schema.posts.id, saveRows.map((s) => s.postId)));
      const byId = new Map(postRows.map((p) => [p.id, p]));
      const ordered = saveRows
        .map((s) => byId.get(s.postId))
        .filter((p): p is PostRow => !!p);
      return { posts: await postViews(ctx, db, viewer.id, ordered) };
    },
  }),

  getStatuses: defineAction({
    description:
      "Returns every real status that has not expired yet (statuses last 24 hours), newest first, including the signed-in user's own.",
    request: z.object({ token: z.string() }),
    response: z.object({ statuses: z.array(statusViewSchema) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireUser(db, args.token);
      const now = new Date();
      const rows = await db
        .select()
        .from(schema.statuses)
        .orderBy(desc(schema.statuses.id))
        .limit(200);
      const userRows = await db.select().from(schema.users);
      const userById = new Map(userRows.map((u) => [u.id, u]));
      const live = rows.filter((s) => s.expiresAt.getTime() > now.getTime());
      const statuses: z.infer<typeof statusViewSchema>[] = [];
      for (const s of live) {
        const u = userById.get(s.userId);
        statuses.push({
          id: s.id,
          text: s.text,
          mediaUrl: s.mediaBlobKey ? await ctx.blobs.getUrl(s.mediaBlobKey) : null,
          mediaKind: s.mediaType ?? null,
          filter: s.filter,
              created_at: s.createdAt.toISOString(),
              expires_at: s.expiresAt.toISOString(),
          author: u
            ? { id: u.id, name: u.name, username: u.username }
            : { id: s.userId, name: "Conta removida", username: "removida" },
        });
      }
      return { statuses };
    },
  }),

  createStatus: defineAction({
    description:
      "Publishes a story as the signed-in user: a real photo or video from the gallery and/or short text, with an optional CSS filter. It stays visible for 24 hours and then disappears.",
    request: z.object({
      token: z.string(),
      text: z.string().trim().max(140).default(""),
      filter: z.string().trim().max(30).nullable().default(null),
      media: mediaInputSchema.optional(),
    }),
    response: z.object({ status: statusViewSchema }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const viewer = await requireUser(db, args.token);
      if (!args.text.trim() && !args.media) {
        throw new Error("Escolha uma foto ou vídeo, ou escreva alguma coisa para o story.");
      }
      let mediaBlobKey: string | null = null;
      let mediaType: "image" | "video" | null = null;
      if (args.media) {
        const stored = await storeMedia(ctx, viewer.id, "stories", args.media);
        mediaBlobKey = stored.blobKey;
        mediaType = stored.kind;
      }
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const [status] = await db
        .insert(schema.statuses)
        .values({
          userId: viewer.id,
          text: args.text.trim(),
          mediaBlobKey,
          mediaType,
          filter: args.filter,
          expiresAt,
        })
        .returning();
      if (!status) {
        if (mediaBlobKey) await ctx.blobs.delete(mediaBlobKey).catch(() => {});
        throw new Error("Não deu para publicar o story. Tente de novo.");
      }
      ctx.invalidateQueries();
      return {
        status: {
          id: status.id,
          text: status.text,
          mediaUrl: mediaBlobKey ? await ctx.blobs.getUrl(mediaBlobKey) : null,
          mediaKind: mediaType,
          filter: status.filter,
          created_at: status.createdAt.toISOString(),
          expires_at: status.expiresAt.toISOString(),
          author: { id: viewer.id, name: viewer.name, username: viewer.username },
        },
      };
    },
  }),

  deleteStatus: defineAction({
    description: "Deletes one of the signed-in user's own statuses.",
    request: z.object({ token: z.string(), statusId: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<OkResponse> {
      const db = ctx.db<typeof schema>();
      const viewer = await requireUser(db, args.token);
      const [status] = await db
        .select()
        .from(schema.statuses)
        .where(eq(schema.statuses.id, args.statusId))
        .limit(1);
      if (!status) throw new Error("Esse status não existe mais.");
      if (status.userId !== viewer.id) {
        throw new Error("Você só pode excluir os seus status.");
      }
      await db.delete(schema.statuses).where(eq(schema.statuses.id, status.id));
      if (status.mediaBlobKey) await ctx.blobs.delete(status.mediaBlobKey).catch(() => {});
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getNotifications: defineAction({
    description:
      "Returns the signed-in user's real notifications (likes, comments and new followers on their own content), newest first, plus the unread count.",
    request: z.object({ token: z.string() }),
    response: z.object({
      notifications: z.array(notificationViewSchema),
      unreadCount: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const viewer = await requireUser(db, args.token);
      const rows = await db
        .select()
        .from(schema.notifications)
        .where(eq(schema.notifications.userId, viewer.id))
        .orderBy(desc(schema.notifications.id))
        .limit(100);
      const userRows = await db.select().from(schema.users);
      const userById = new Map(userRows.map((u) => [u.id, u]));
      return {
        notifications: rows.map((n) => {
          const u = userById.get(n.actorId);
          return {
            id: n.id,
            type: n.type,
            text: n.text,
            postId: n.postId,
            read: n.read,
            created_at: n.createdAt.toISOString(),
            actor: u
              ? { id: u.id, name: u.name, username: u.username }
              : { id: n.actorId, name: "Conta removida", username: "removida" },
          };
        }),
        unreadCount: rows.filter((n) => !n.read).length,
      };
    },
  }),

  markNotificationsRead: defineAction({
    description: "Marks every notification of the signed-in user as read.",
    request: z.object({ token: z.string() }),
    response: okResponse,
    async handler(ctx, args): Promise<OkResponse> {
      const db = ctx.db<typeof schema>();
      const viewer = await requireUser(db, args.token);
      await db
        .update(schema.notifications)
        .set({ read: true })
        .where(eq(schema.notifications.userId, viewer.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getReels: defineAction({
    description:
      "Returns every real short video (reel) published on the network, newest first, with likes and comments.",
    request: z.object({ token: z.string() }),
    response: z.object({ posts: z.array(postViewSchema) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const viewer = await requireUser(db, args.token);
      const postRows = await db
        .select()
        .from(schema.posts)
        .where(eq(schema.posts.kind, "reel"))
        .orderBy(desc(schema.posts.id))
        .limit(100);
      return { posts: await postViews(ctx, db, viewer.id, postRows) };
    },
  }),

  listConversations: defineAction({
    description:
      "Lists the signed-in user's Direct conversations with real people, newest message first, plus the total unread count.",
    request: z.object({ token: z.string() }),
    response: z.object({
      conversations: z.array(
        z.object({
          person: authorSchema,
          lastText: z.string(),
          lastAt: z.string(),
          lastMine: z.boolean(),
          unread: z.number(),
        }),
      ),
      unreadCount: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const viewer = await requireUser(db, args.token);
      // Only my own messages, filtered in SQL — not everybody's.
      const mine = await db
        .select()
        .from(schema.messages)
        .where(
          or(
            eq(schema.messages.senderId, viewer.id),
            eq(schema.messages.recipientId, viewer.id),
          ),
        )
        .orderBy(desc(schema.messages.id))
        .limit(500);
      const otherIds = [
        ...new Set(
          mine.map((m) => (m.senderId === viewer.id ? m.recipientId : m.senderId)),
        ),
      ];
      const userRows =
        otherIds.length > 0
          ? await db
              .select()
              .from(schema.users)
              .where(inArray(schema.users.id, otherIds))
          : [];
      const userById = new Map(userRows.map((u) => [u.id, u]));
      const byPerson = new Map<number, (typeof mine)[number]>();
      const unreadByPerson = new Map<number, number>();
      for (const m of mine) {
        const otherId = m.senderId === viewer.id ? m.recipientId : m.senderId;
        if (!byPerson.has(otherId)) byPerson.set(otherId, m);
        if (m.recipientId === viewer.id && !m.read) {
          unreadByPerson.set(otherId, (unreadByPerson.get(otherId) ?? 0) + 1);
        }
      }
      const conversations = [...byPerson.entries()]
        .map(([otherId, last]) => {
          const u = userById.get(otherId);
          return {
            person: u
              ? { id: u.id, name: u.name, username: u.username }
              : { id: otherId, name: "Conta removida", username: "removida" },
            lastText: messagePreviewText(last),
            lastAt: last.createdAt.toISOString(),
            lastMine: last.senderId === viewer.id,
            unread: unreadByPerson.get(otherId) ?? 0,
          };
        })
        .sort((a, b) => b.lastAt.localeCompare(a.lastAt));
      return {
        conversations,
        unreadCount: conversations.reduce((sum, c) => sum + c.unread, 0),
      };
    },
  }),

  getConversation: defineAction({
    description:
      "Returns the Direct message thread between the signed-in user and one real person, oldest first (text, photo/video and forwarded post or reel messages included), and marks their messages as read.",
    request: z.object({ token: z.string(), username: z.string().min(1).max(20) }),
    response: z.object({
      person: authorSchema,
      messages: z.array(messageViewSchema),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const viewer = await requireUser(db, args.token);
      const [target] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.username, normalizeUsername(args.username)))
        .limit(1);
      if (!target) throw new Error("Essa pessoa não existe na Conecta.");
      // Both directions of this one conversation, filtered in SQL with
      // and/or — never the whole messages table filtered in memory.
      // Newest 500, then flipped back to oldest-first for display.
      const rows = await db
        .select()
        .from(schema.messages)
        .where(
          or(
            and(
              eq(schema.messages.senderId, viewer.id),
              eq(schema.messages.recipientId, target.id),
            ),
            and(
              eq(schema.messages.senderId, target.id),
              eq(schema.messages.recipientId, viewer.id),
            ),
          ),
        )
        .orderBy(desc(schema.messages.id))
        .limit(500);
      const thread = rows.reverse();
      await db
        .update(schema.messages)
        .set({ read: true })
        .where(
          and(eq(schema.messages.senderId, target.id), eq(schema.messages.recipientId, viewer.id)),
        );
      ctx.invalidateQueries();
      return {
        person: { id: target.id, name: target.name, username: target.username },
        messages: await messageViews(ctx, db, viewer.id, thread),
      };
    },
  }),

  sendMessage: defineAction({
    description:
      "Sends a Direct message from the signed-in user to one real person and saves it on the server. The message can be text, one photo or video uploaded from the gallery, and/or a post or reel forwarded from the feed (sharedPostId, the share button).",
    request: z.object({
      token: z.string(),
      username: z.string().min(1).max(20),
      text: z.string().trim().max(1000).default(""),
      media: mediaInputSchema.optional(),
      sharedPostId: z.number().int().positive().nullable().default(null),
    }),
    response: z.object({ message: messageViewSchema }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const viewer = await requireUser(db, args.token);
      const [target] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.username, normalizeUsername(args.username)))
        .limit(1);
      if (!target) throw new Error("Essa pessoa não existe na Conecta.");
      if (target.id === viewer.id) throw new Error("Você não pode mandar mensagem para si mesmo.");
      const text = args.text.trim();
      if (!text && !args.media && args.sharedPostId === null) {
        throw new Error("Escreva alguma coisa ou escolha uma foto ou vídeo para enviar.");
      }
      if (args.sharedPostId !== null) {
        const [shared] = await db
          .select({ id: schema.posts.id })
          .from(schema.posts)
          .where(eq(schema.posts.id, args.sharedPostId))
          .limit(1);
        if (!shared) throw new Error("Esse post não existe mais.");
      }
      let mediaBlobKey: string | null = null;
      let mediaType: "image" | "video" | null = null;
      if (args.media) {
        const stored = await storeMedia(ctx, viewer.id, "direct", args.media);
        mediaBlobKey = stored.blobKey;
        mediaType = stored.kind;
      }
      const [message] = await db
        .insert(schema.messages)
        .values({
          senderId: viewer.id,
          recipientId: target.id,
          text,
          mediaBlobKey,
          mediaType,
          sharedPostId: args.sharedPostId,
        })
        .returning();
      if (!message) {
        if (mediaBlobKey) await ctx.blobs.delete(mediaBlobKey).catch(() => {});
        throw new Error("Não deu para enviar. Tente de novo.");
      }
      ctx.invalidateQueries();
      const [view] = await messageViews(ctx, db, viewer.id, [message]);
      if (!view) throw new Error("Não deu para enviar. Tente de novo.");
      return { message: view };
    },
  }),
} satisfies ActionsModule;
