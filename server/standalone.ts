// v3 (11/12/2026): corrigido o safeJoin — antes todo /assets/* caía no
// index.html e a página ficava em branco no Railway.
// Servidor standalone da Conecta — roda o aplicativo fora do Muse.
//
// O que ele faz:
//   1. Abre (ou cria) o banco SQLite em DATA_DIR/conecta.db e aplica as
//      migrações da pasta drizzle/ na ordem (0001 até 0007).
//   2. Serve a tela da Conecta (client-dist/, que já vem pronta).
//   3. Responde POST /actions no mesmo formato que o aplicativo espera:
//      recebe { action, args } e devolve { data } — ou { error } quando
//      alguma coisa é recusada (ex.: @ já existe, senha errada).
//   4. Serve as fotos e vídeos enviados em GET /blobs/... (arquivos
//      guardados em DATA_DIR/blobs). Por isso o DATA_DIR precisa estar
//      num volume persistente no Railway — sem volume, o banco e as
//      fotos somem a cada novo deploy.
//
// Para rodar localmente:  bun install  &&  bun run server/standalone.ts
// Variáveis de ambiente:
//   PORT      porta do servidor (o Railway define sozinho; padrão: 3000)
//   DATA_DIR  onde ficam o banco e as fotos (padrão: ./data)

import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { join, resolve, extname } from "node:path";
import { mkdir, writeFile, unlink } from "node:fs/promises";
import { Actions } from "./actions";
import * as schema from "./schema";

const ROOT = resolve(import.meta.dir, "..");
const DATA_DIR = process.env.DATA_DIR ?? join(ROOT, "data");
const DB_PATH = join(DATA_DIR, "conecta.db");
const BLOBS_DIR = join(DATA_DIR, "blobs");
const PORT = Number(process.env.PORT ?? "3000");

await mkdir(BLOBS_DIR, { recursive: true });

const sqlite = new Database(DB_PATH);
const db = drizzle(sqlite, { schema });

// Cria as tabelas na primeira vez e aplica as mudanças depois.
migrate(db, { migrationsFolder: join(ROOT, "drizzle") });

// ---- arquivos de mídia (blobs) guardados como arquivos normais ----
const MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
};

const ctx = {
  db: () => db,
  blobs: {
    async put(key: string, bytes: Uint8Array, _opts: { contentType: string }) {
      const file = join(BLOBS_DIR, key);
      await mkdir(join(file, ".."), { recursive: true });
      await writeFile(file, bytes);
    },
    async getUrl(key: string) {
      return `/blobs/${key}`;
    },
    async delete(key: string) {
      await unlink(join(BLOBS_DIR, key)).catch(() => {});
    },
  },
  invalidateQueries: () => {},
};

// ---- servidor HTTP ----
const CLIENT_DIR = join(ROOT, "client-dist");
const STATIC_MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webp": "image/webp",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

// path.resolve trata um sub que começa com "/" como caminho absoluto e
// ignora o base — então "/assets/index.js" virava "/assets/index.js" e
// caía fora de client-dist. Tiramos as barras iniciais antes de resolver.
// (Também vale para /blobs/ — a chave lá já vem sem barra, mas o fix cobre.)
function safeJoin(base: string, sub: string) {
  const clean = sub.replace(/^\/+/, "");
  const p = resolve(base, clean);
  if (p !== base && !p.startsWith(base + "/")) return null;
  return p;
}

Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);

    // --- ações do aplicativo: login, criar conta, postar, curtir... ---
    if (url.pathname === "/actions" && req.method === "POST") {
      let body: any;
      try {
        body = await req.json();
      } catch {
        return Response.json({ error: "Pedido inválido." }, { status: 400 });
      }
      const action = (Actions as Record<string, any>)[body?.action];
      if (!action) {
        return Response.json({ error: "Ação desconhecida." }, { status: 404 });
      }
      try {
        const args = action.request ? action.request.parse(body.args ?? {}) : (body.args ?? {});
        const data = await action.handler(ctx, args);
        if (action.response) action.response.parse(data);
        return Response.json({ data });
      } catch (err: any) {
        const message =
          err?.issues?.[0]?.message ?? err?.message ?? "Deu um erro. Tente de novo.";
        return Response.json({ error: String(message) }, { status: 400 });
      }
    }

    // --- fotos e vídeos enviados ---
    if (url.pathname.startsWith("/blobs/")) {
      const key = decodeURIComponent(url.pathname.slice("/blobs/".length));
      const file = safeJoin(BLOBS_DIR, key);
      if (!file) return new Response("Não encontrado.", { status: 404 });
      const f = Bun.file(file);
      if (!(await f.exists())) return new Response("Não encontrado.", { status: 404 });
      return new Response(f, {
        headers: {
          "content-type": MIME_BY_EXT[extname(file).toLowerCase()] ?? "application/octet-stream",
          "cache-control": "public, max-age=86400",
        },
      });
    }

    // --- tela do aplicativo (arquivos prontos) ---
    let path = url.pathname === "/" ? "/index.html" : url.pathname;
    let filePath = safeJoin(CLIENT_DIR, path);
    let file = filePath ? Bun.file(filePath) : null;
    if (!file || !(await file.exists())) {
      // Qualquer outro caminho abre a tela principal (o app é de uma página só).
      file = Bun.file(join(CLIENT_DIR, "index.html"));
      filePath = join(CLIENT_DIR, "index.html");
    }
    return new Response(file, {
      headers: { "content-type": STATIC_MIME[extname(filePath ?? "").toLowerCase()] ?? "application/octet-stream" },
    });
  },
});

console.log(`Conecta no ar na porta ${PORT} — banco em ${DB_PATH}`);
