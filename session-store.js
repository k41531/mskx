import fs from "fs";
import path from "path";
import createLogger from "./utils/logger.js";

const log = createLogger("session-store");

const DATA_DIR = path.join(
  path.dirname(new URL(import.meta.url).pathname),
  "data"
);
const STORE_PATH = path.join(DATA_DIR, "sessions.json");

/**
 * ディスクからセッションマッピングを読み込む
 *
 * @param {number} timeoutMs - この時間を超えたアイドルセッションを除外（ms）
 * @returns {Map<string, {sessionId: string, lastActivity: number}>}
 */
export function loadSessions(timeoutMs) {
  try {
    if (!fs.existsSync(STORE_PATH)) {
      return new Map();
    }
    const raw = JSON.parse(fs.readFileSync(STORE_PATH, "utf-8"));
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
      error: e.message,
    });
    return new Map();
  }
}

/**
 * セッションマッピングをディスクに保存（アトミック書き込み）
 *
 * @param {Map<string, {sessionId: string|null, lastActivity: number}>} sessions
 */
export function saveSessions(sessions) {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }

    const data = {};
    for (const [channelId, session] of sessions) {
      if (session.sessionId) {
        data[channelId] = {
          sessionId: session.sessionId,
          lastActivity: session.lastActivity,
        };
      }
    }

    const tmpPath = STORE_PATH + ".tmp";
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2));
    fs.renameSync(tmpPath, STORE_PATH);
  } catch (e) {
    log.error("failed to save sessions", { error: e.message });
  }
}
