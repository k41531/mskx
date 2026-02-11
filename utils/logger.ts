/**
 * 軽量構造化ロガー（JSON行形式、外部依存なし）
 * stdout/stderr出力に加え、日次ローテーションのログファイルに書き出す
 */

import fs from "fs";
import path from "path";
import { LOG } from "../config.ts";
import type { Logger } from "../types.ts";

// ファイルストリーム管理
let currentDate = "";
let fileStream: fs.WriteStream | null = null;
let fileWriteEnabled = true;

function getDateString(): string {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD
}

function ensureLogDir(): void {
  if (!fs.existsSync(LOG.DIR)) {
    fs.mkdirSync(LOG.DIR, { recursive: true });
  }
}

function cleanOldLogs(): void {
  try {
    const files = fs.readdirSync(LOG.DIR);
    const cutoff = Date.now() - LOG.MAX_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    for (const file of files) {
      if (!file.startsWith("bot-") || !file.endsWith(".log")) continue;
      const filePath = path.join(LOG.DIR, file);
      const stat = fs.statSync(filePath);
      if (stat.mtimeMs < cutoff) {
        fs.unlinkSync(filePath);
      }
    }
  } catch {
    // クリーンアップ失敗はBotの動作に影響しない
  }
}

function getFileStream(): fs.WriteStream | null {
  if (!fileWriteEnabled) return null;

  const today = getDateString();
  if (today !== currentDate || !fileStream) {
    // 日付が変わった or 初回 → ストリームを再作成
    if (fileStream) {
      fileStream.end();
    }
    try {
      ensureLogDir();
      currentDate = today;
      fileStream = fs.createWriteStream(
        path.join(LOG.DIR, `bot-${today}.log`),
        { flags: "a" }
      );
      fileStream.on("error", () => {
        fileWriteEnabled = false;
        fileStream = null;
      });
    } catch {
      fileWriteEnabled = false;
      return null;
    }
  }
  return fileStream;
}

// 起動時に古いログを削除
try {
  ensureLogDir();
  cleanOldLogs();
} catch {
  // 起動時のクリーンアップ失敗は無視
}

function createLogger(module: string): Logger {
  function log(level: string, msg: string, data: Record<string, unknown> = {}) {
    const entry = {
      ts: new Date().toISOString(),
      level,
      module,
      msg,
      ...data,
    };
    const line = JSON.stringify(entry) + "\n";

    // stdout/stderr 出力
    const stream = level === "error" ? process.stderr : process.stdout;
    stream.write(line);

    // ファイル出力
    const fs = getFileStream();
    if (fs) {
      fs.write(line);
    }
  }

  return {
    debug: (msg, data) => log("debug", msg, data),
    info: (msg, data) => log("info", msg, data),
    warn: (msg, data) => log("warn", msg, data),
    error: (msg, data) => log("error", msg, data),
  };
}

export default createLogger;
