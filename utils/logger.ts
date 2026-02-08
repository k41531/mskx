/**
 * 軽量構造化ロガー（JSON行形式、外部依存なし）
 */

import type { Logger } from "../types.ts";

function createLogger(module: string): Logger {
  function log(level: string, msg: string, data: Record<string, unknown> = {}) {
    const entry = {
      ts: new Date().toISOString(),
      level,
      module,
      msg,
      ...data,
    };
    const stream = level === "error" ? process.stderr : process.stdout;
    stream.write(JSON.stringify(entry) + "\n");
  }

  return {
    debug: (msg, data) => log("debug", msg, data),
    info: (msg, data) => log("info", msg, data),
    warn: (msg, data) => log("warn", msg, data),
    error: (msg, data) => log("error", msg, data),
  };
}

export default createLogger;
