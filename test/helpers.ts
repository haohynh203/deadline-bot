import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import type { Env } from "../src/env";

/** Minimal D1 stand-in backed by node:sqlite. */
export function fakeD1(): D1Database {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("schema.sql", "utf8"));
  const stmt = (sql: string, args: unknown[] = []): any => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...(args as any[])) }),
    first: async () => db.prepare(sql).get(...(args as any[])) ?? null,
    run: async () => { const r = db.prepare(sql).run(...(args as any[])); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
  });
  return { prepare: (sql: string) => stmt(sql) } as any;
}

export function makeEnv(): Env {
  return { DB: fakeD1(), BOT_TOKEN: "T", GEMINI_API_KEY: "G", WEBHOOK_SECRET: "S", OWNER_CHAT_ID: "42", BOT_USERNAME: "deadline_toi_choi_bot", RETRY_DELAY_MS: 0 };
}

/** Mocks global fetch; records Telegram calls; Gemini answered by `gemini`; voice files served by `file`. */
export function mockFetch(gemini: () => unknown = () => ({}), file: () => Response = () => new Response(new Uint8Array([1, 2, 3]))) {
  const tg: { method: string; body: any }[] = [];
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (url.includes("api.telegram.org/file/")) { tg.push({ method: "download", body }); return file(); }
    if (url.includes("api.telegram.org")) {
      const method = url.split("/").pop()!;
      tg.push({ method, body });
      return Response.json({ ok: true, result: method === "getFile" ? { file_path: "voice/file_1.oga" } : { message_id: 1 } });
    }
    const g = gemini();
    if (g instanceof Response) return g;
    return Response.json(g);
  });
  vi.stubGlobal("fetch", fn);
  return { tg, fn };
}

export const msg = (text: string, chatId = 42) => ({ update_id: 1, message: { message_id: 5, chat: { id: chatId }, text } });

export function req(update: unknown, secret = "S") {
  return new Request("https://x/webhook", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": secret, "content-type": "application/json" }, body: JSON.stringify(update) });
}
