import fs from "fs";
import path from "path";
import createLogger from "../utils/logger.ts";
import type { Session, PersistedSession } from "../types.ts";

const log = createLogger("session-store");

const DATA_DIR = path.join(
  path.dirname(new URL(import.meta.url).pathname),
  "..",
  "data"
);
const STORE_PATH = path.join(DATA_DIR, "sessions.json");

/**
 * ディスクからセッションマッピングを読み込む
 */
export function loadSessions(timeoutMs: number): Map<string, PersistedSession> {
  try {
    if (!fs.existsSync(STORE_PATH)) {
      return new Map();
    }
    const raw: Record<string, PersistedSession> = JSON.parse(fs.readFileSync(STORE_PATH, "utf-8"));
    const now = Date.now();
    const entries = Object.entries(raw).filter(
      ([, v]) => v.sessionId && now - v.lastActivity <= timeoutMs
    );
    const filtered = Object.keys(raw).length - entries.length;
    if (entries.length > 0 || filtered > 0) {
      log.info("loaded persisted sessions", {
        count: entries.length,
        filtered,
      });
    }
    return new Map(entries);
  } catch (e) {
    log.warn("failed to load sessions, starting fresh", {
      error: (e as Error).message,
    });
    return new Map();
  }
}

/**
 * セッションマッピングをディスクに保存（アトミック書き込み）
 */
export function saveSessions(sessions: Map<string, Session>): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }

    const data: Record<string, PersistedSession> = {};
    for (const [channelId, session] of sessions) {
      if (session.sessionId) {
        data[channelId] = {
          sessionId: session.sessionId,
          lastActivity: session.lastActivity,
          ...(session.interrupted && { interrupted: session.interrupted }),
        };
      }
    }

    const tmpPath = STORE_PATH + ".tmp";
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2));
    fs.renameSync(tmpPath, STORE_PATH);
  } catch (e) {
    log.error("failed to save sessions", { error: (e as Error).message });
  }
}
