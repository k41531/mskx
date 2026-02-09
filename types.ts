import type { SendableChannels, Message } from "discord.js";

// セッション関連
export interface Session {
  sessionId: string | null;
  lastActivity: number;
  running: boolean;
  abortController: AbortController | null;
  /** クラッシュ復旧用: 実行中だったタスクの情報 */
  interrupted?: InterruptedTask;
}

export interface PersistedSession {
  sessionId: string;
  lastActivity: number;
  /** クラッシュ時復旧用: 実行中だったタスクの情報 */
  interrupted?: InterruptedTask;
}

export interface InterruptedTask {
  prompt: string;
  channelId: string;
  messageId: string;
}

// プロジェクト関連
export interface Project {
  name: string;
  path: string;
  branch?: string;
}

export interface ProjectWithChannel extends Project {
  channelId: string;
}

// Git 関連
export interface FileStatus {
  status: string;
  file: string;
}

export interface CommitResult {
  success: boolean;
  pushed: boolean;
  message: string;
}

// Claude 実行関連
export interface RunClaudeOptions {
  contextId: string;
  channel?: SendableChannels;
  timeout?: number;
  onProgress?: (event: ProgressEvent) => Promise<void> | void;
  _retried?: boolean;
  /** クラッシュ復旧用: 元メッセージID */
  messageId?: string;
  /** クラッシュ復旧用: 元チャンネル/スレッドID */
  channelId?: string;
}

export interface RunClaudeResult {
  success: boolean;
  output: string;
  error?: string;
  costUsd?: number;
  numTurns?: number;
}

export interface ProgressEvent {
  type: "assistant" | "tool";
  text?: string;
  summary?: string;
}

// Logger
export interface Logger {
  debug: (msg: string, data?: Record<string, unknown>) => void;
  info: (msg: string, data?: Record<string, unknown>) => void;
  warn: (msg: string, data?: Record<string, unknown>) => void;
  error: (msg: string, data?: Record<string, unknown>) => void;
}

// Question Bridge
export interface PendingQuestion {
  resolve: (value: string) => void;
  reject: (reason: Error) => void;
  timeoutId: ReturnType<typeof setTimeout>;
}

// Commands
export type CommandHandler = (message: Message) => Promise<void>;
