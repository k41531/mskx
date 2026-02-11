/**
 * 設定値の一元管理
 */

import path from "path";

export const BOT_ROOT = path.dirname(new URL(import.meta.url).pathname);

// Discord メッセージ制限
export const DISCORD = {
  MAX_MESSAGE_LENGTH: 1900,
  MAX_EMBED_DESCRIPTION: 4000,
  MAX_FIELD_VALUE: 1000,
  MAX_ERROR_DISPLAY: 1500,
  MAX_LOG_DISPLAY: 300,
  MAX_SUMMARY_DISPLAY: 500,
  MAX_COMMIT_DIFF_DISPLAY: 200,
} as const;

// Embed カラー
export const COLORS = {
  SUCCESS: 0x00ae86,
  PRIMARY: 0x5865f2,
  QUESTION: 0xe67e22, // 質問通知（オレンジ）
} as const;

// Claude 実行設定
export const CLAUDE = {
  TIMEOUT_MS: 10 * 60 * 1000, // 10分
  MAX_TURNS: 30,
} as const;

// セッション管理
export const SESSION = {
  TIMEOUT_MS: 30 * 60 * 1000, // 30分アイドルタイムアウト
  CLEANUP_INTERVAL_MS: 5 * 60 * 1000, // 5分ごとにクリーンアップ
} as const;

// 質問ブリッジ設定
export const QUESTION = {
  TIMEOUT_MS: 2 * 60 * 1000, // 2分
} as const;

// 起動通知
export const NOTIFY = {
  CHANNEL_ID: process.env.NOTIFY_CHANNEL_ID || "",
} as const;

// スレッド設定
export const THREAD = {
  AUTO_ARCHIVE_DURATION: 1440, // 24時間（分）
  NAME_MAX_LENGTH: 100,
} as const;

// ストリーミング表示
export const STREAMING = {
  FLUSH_INTERVAL_MS: 2000, // バッファのフラッシュ間隔
} as const;

// コミットメッセージ生成（Haiku）
export const COMMIT = {
  GENERATE_TIMEOUT_MS: 30_000 as number,
  MAX_DIFF_LENGTH: 8000 as number,
} as const;

// ログファイル
export const LOG = {
  DIR: path.join(BOT_ROOT, "data", "logs"),
  MAX_RETENTION_DAYS: 7 as number,
} as const;

// グレースフルシャットダウン
export const SHUTDOWN = {
  WAIT_TIMEOUT_MS: 5000,
  POLL_INTERVAL_MS: 200,
} as const;

// 自己改善
export const SELF = {
  VERIFY_TIMEOUT_MS: 60_000 as number, // 各チェックに60秒
  HISTORY_FILE: "self-modifications.jsonl",
} as const;
