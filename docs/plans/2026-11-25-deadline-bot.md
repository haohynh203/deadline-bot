# Deadline Bot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Personal Telegram bot on Cloudflare Workers that stores deadlines (via `/add` or Gemini-parsed natural language), sends a 07:00 VN daily summary and a one-time 80% warning.

**Architecture:** One Worker with `fetch` (Telegram webhook) and `scheduled` (cron every minute) handlers. D1 stores deadlines and pending drafts. Pure logic (date parsing, 80% math, message formatting) lives in separate modules tested with vitest; I/O (Telegram, Gemini, D1) is thin.

**Tech Stack:** TypeScript, wrangler, Cloudflare D1, vitest + `@cloudflare/vitest-pool-workers`, Gemini REST API (`generateContent`, Flash model — verify current model name via docs at implementation time).

**Spec:** `docs/design.md`

## Global Constraints
- Timezone: Asia/Ho_Chi_Minh (UTC+7, no DST). Store all times as UTC epoch ms.
- Only `OWNER_CHAT_ID` is served; other chats are silently ignored.
- Webhook rejects requests whose `X-Telegram-Bot-Api-Secret-Token` != `WEBHOOK_SECRET` (403).
- Secrets: `BOT_TOKEN`, `GEMINI_API_KEY`, `WEBHOOK_SECRET`; var `OWNER_CHAT_ID`.
- `/add` default time when omitted: 23:59 VN.
- Warn moment: `created_at + 0.8 * (due_at - created_at)`, once (warned=1).
- Summary at cron `0 0 * * *` UTC equivalent — detect in the every-minute cron when VN time is 07:00.
- No Co-Authored-By / attribution lines in commits.

## Review Focus
- `/add` with a date already past this year (e.g. `/add 01/01 x` on 25/11) → roll to next year. Test in Task 2.
- Invalid date (`31/02`) or missing title → reply with usage, don't save. Test in Task 2.
- Deadline added with due already past or <1 min away → warn time ≤ now; warn on next cron, never crash. Test in Task 4.
- Gemini returns non-JSON / API error → bot replies "không hiểu, dùng /add" and saves nothing. Test in Task 3.
- Pressing ✅ on an already-handled draft (double tap) → no duplicate row. Test in Task 3.

---

## File Structure
- `wrangler.toml` — worker config, D1 binding `DB`, cron `* * * * *`.
- `schema.sql` — tables.
- `src/index.ts` — fetch/scheduled entry, routing.
- `src/time.ts` — VN time helpers, `/add` date parsing.
- `src/db.ts` — D1 queries.
- `src/telegram.ts` — sendMessage, answerCallbackQuery, inline keyboard.
- `src/gemini.ts` — natural-language extraction.
- `src/format.ts` — summary/warn/list text.
- `src/cron.ts` — warnings + summary.
- `test/*.test.ts`.
- `README.md` — setup & deploy.

### Task 1: Scaffold + time module

**Files:** Create `package.json`, `tsconfig.json`, `wrangler.toml`, `vitest.config.ts`, `schema.sql`, `src/time.ts`, `test/time.test.ts`; `git init`.

**Interfaces — Produces:**
- `parseAddArgs(text: string, now: number): { title: string; due: number } | null`
- `warnAt(created: number, due: number): number`
- `formatVN(ms: number): string` → `"dd/mm HH:MM"`
- `vnHourMinute(ms: number): { h: number; m: number }`

`schema.sql`:
```sql
CREATE TABLE deadlines (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, created_at INTEGER NOT NULL, due_at INTEGER NOT NULL, warned INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0);
CREATE TABLE pending (id INTEGER PRIMARY KEY AUTOINCREMENT, payload TEXT NOT NULL, created_at INTEGER NOT NULL);
```

- [ ] Step 1: Tests: `parseAddArgs("05/12 17:00 Nộp báo cáo", now=2026-11-25T00:00Z)` → due = 2026-12-05T10:00Z, title "Nộp báo cáo"; `"05/12 Nộp"` → 2026-12-05T16:59Z; `"01/01 x"` → 2027-01-01; `"05/12/2027 x"` year honored; `"31/02 x"` → null; `"05/12"` (no title) → null; `warnAt(0, 1000) === 800`; `formatVN(Date.UTC(2026,11,5,10,0))==="05/12 17:00"`.
- [ ] Step 2: `npx vitest run` → FAIL.
- [ ] Step 3: Implement `src/time.ts` (offset arithmetic +7h, no Intl dependency).
- [ ] Step 4: `npx vitest run` → PASS.
- [ ] Step 5: Commit `feat: scaffold and time helpers`.

### Task 2: Webhook, auth, commands

**Files:** `src/index.ts`, `src/db.ts`, `src/telegram.ts`, `src/format.ts`, `test/commands.test.ts`.

**Interfaces — Produces:**
- `db.addDeadline(db, title, created, due): Promise<number>`; `listOpen(db): Promise<Deadline[]>` (done=0, order due_at); `markDone(db,id): Promise<boolean>`; `remove(db,id): Promise<boolean>`; `dueForWarning(db, now): Promise<Deadline[]>`; `setWarned(db,id)`.
- `type Deadline = { id:number; title:string; created_at:number; due_at:number; warned:number; done:number }`
- `tg.send(env, text, replyMarkup?)`, `tg.answerCallback(env, id, text?)`, `tg.editMessage(env, messageId, text)`.
- `formatList(items: Deadline[], now: number): string` — marks overdue with "⚠️ quá hạn".

- [ ] Step 1: Tests (fetch Telegram mocked): wrong secret → 403; other chat_id → 200, nothing sent; `/add 05/12 17:00 X` → row inserted, reply contains "05/12 17:00"; `/add 31/02 x` → usage reply, no row; `/list` shows items; `/done 1` sets done; `/del 99` → "không tìm thấy".
- [ ] Step 2: Run → FAIL. Step 3: Implement. Step 4: Run → PASS.
- [ ] Step 5: Commit `feat: telegram commands`.

### Task 3: Gemini natural-language add

**Files:** `src/gemini.ts`, modify `src/index.ts`, `test/gemini.test.ts`.

**Interfaces — Produces:** `extract(env, text, now): Promise<{ items: {title:string; due:number}[] } | { ask: string } | null>` (null on error/invalid). Request uses `responseMimeType: "application/json"`, prompt includes current VN datetime and weekday, asks for ISO `due` with `+07:00`.

Flow: non-command text → `extract` → items: store `pending` row (JSON), send preview with buttons `ok:<pendingId>` / `no:<pendingId>`; `ask` → send it; null → "Mình không hiểu, thử /add dd/mm hh:mm nội dung". Callback `ok:` → insert deadlines, delete pending, edit message "✅ Đã lưu"; pending missing → answerCallback "Đã xử lý rồi".

- [ ] Step 1: Tests (Gemini fetch mocked): valid JSON → pending row + keyboard; garbage response → fallback text, no rows; `ok:` twice → exactly one deadline; `no:` → pending deleted, zero deadlines.
- [ ] Step 2–4: FAIL → implement → PASS.
- [ ] Step 5: Commit `feat: gemini natural language add`.

### Task 4: Cron

**Files:** `src/cron.ts`, modify `src/index.ts` (`scheduled`), `test/cron.test.ts`.

**Interfaces — Produces:** `runCron(env, now: number): Promise<void>`. `dueForWarning` = done=0 AND warned=0 AND `created_at + 0.8*(due_at-created_at) <= now`.

- [ ] Step 1: Tests: item at 79% → no message; 80% → one warning, warned=1; second run → no repeat; item already past due on creation → warned next run; now = 00:00 UTC → summary sent with overdue marked; 00:01 UTC → no summary; no open items at 7h → "Không có deadline nào 🎉".
- [ ] Step 2–4: FAIL → implement → PASS.
- [ ] Step 5: Commit `feat: cron warnings and daily summary`.

### Task 5: README & deploy

**Files:** `README.md`, `.dev.vars.example`.

- [ ] Step 1: Document: BotFather token, get chat id, `wrangler d1 create deadline-bot` + `wrangler d1 execute deadline-bot --remote --file schema.sql`, `wrangler secret put` ×3, set `OWNER_CHAT_ID`, `wrangler deploy`, `curl .../setWebhook?url=...&secret_token=...`, getting Gemini key at aistudio.google.com.
- [ ] Step 2: `npx tsc --noEmit && npx vitest run` → clean.
- [ ] Step 3: Commit `docs: setup guide`.
