import fs from "fs";
import path from "path";
import createLogger from "../utils/logger.ts";
import type { ModificationRecord } from "../types.ts";

const log = createLogger("self-history");

const DATA_DIR = path.join(
  path.dirname(new URL(import.meta.url).pathname),
  "..",
  "data"
);
const HISTORY_PATH = path.join(DATA_DIR, "self-modifications.jsonl");

/**
 * 修正履歴を追記する
 */
export function recordModification(record: ModificationRecord): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.appendFileSync(HISTORY_PATH, JSON.stringify(record) + "\n");
    log.info("modification recorded", {
      filesChanged: record.filesChanged.length,
      verified: record.verified,
    });
  } catch (e) {
    log.error("failed to record modification", { error: (e as Error).message });
  }
}

/**
 * 最近の修正履歴を取得する
 */
export function getRecentModifications(count = 10): ModificationRecord[] {
  try {
    if (!fs.existsSync(HISTORY_PATH)) {
      return [];
    }
    const lines = fs.readFileSync(HISTORY_PATH, "utf-8")
      .trim()
      .split("\n")
      .filter(Boolean);

    return lines
      .slice(-count)
      .map((line) => JSON.parse(line) as ModificationRecord)
      .reverse();
  } catch (e) {
    log.warn("failed to read modification history", { error: (e as Error).message });
    return [];
  }
}
