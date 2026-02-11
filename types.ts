// ドメイン型のみ — discord.js / SDK の import 禁止

// === セッション ===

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

// === プロジェクト ===

export interface Project {
  name: string;
  path: string;
  branch?: string;
}

export interface ProjectWithChannel extends Project {
  channelId: string;
}

// === Git ===

export interface FileStatus {
  status: string;
  file: string;
}

export interface CommitResult {
  success: boolean;
  pushed: boolean;
  message: string;
}

// === エージェントタスク（Discord ↔ Agent の境界型）===

export interface TaskRequest {
  prompt: string;
  cwd: string;
  contextId: string;
  timeout?: number;
  onProgress?: (event: ProgressEvent) => Promise<void> | void;
  /** MCP ask_user ツール用チャンネル */
  questionChannel?: QuestionChannel;
  /** クラッシュ復旧用: 元メッセージID */
  messageId?: string;
  /** クラッシュ復旧用: 元チャンネル/スレッドID */
  channelId?: string;
  /** 内部用: リトライ済みフラグ */
  _retried?: boolean;
}

export interface TaskResult {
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

/** agent レイヤーが必要とする質問チャンネルの最小インターフェース */
export interface QuestionChannel {
  id: string;
  askQuestion(question: string): Promise<string>;
  /** 未回答の質問をキャンセルする（タスク完了時のクリーンアップ用） */
  cancel(): void;
}

// === 質問ブリッジ ===

export interface PendingQuestion {
  resolve: (value: string) => void;
  reject: (reason: Error) => void;
  timeoutId: ReturnType<typeof setTimeout>;
}

// === Logger ===

export interface Logger {
  debug: (msg: string, data?: Record<string, unknown>) => void;
  info: (msg: string, data?: Record<string, unknown>) => void;
  warn: (msg: string, data?: Record<string, unknown>) => void;
  error: (msg: string, data?: Record<string, unknown>) => void;
}

// === 自己改善 ===

export interface SafetyCheckResult {
  passed: boolean;
  testOutput?: string;
  typecheckOutput?: string;
  errors: string[];
}

export interface ModificationRecord {
  timestamp: number;
  prompt: string;
  filesChanged: string[];
  verified: boolean;
}
