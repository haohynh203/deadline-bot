export interface Env {
  DB: D1Database;
  BOT_TOKEN: string;
  GEMINI_API_KEY: string;
  GEMINI_MODEL?: string;
  RETRY_DELAY_MS?: number;
  WEBHOOK_SECRET: string;
  OWNER_CHAT_ID: string;
  /** If set, only this Telegram user may use the bot (others in the group are ignored). */
  OWNER_USER_ID?: string;
  BOT_USERNAME?: string;
}
