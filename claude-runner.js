import { query } from "@anthropic-ai/claude-agent-sdk";
import { CLAUDE, SESSION } from "./config.js";
import createLogger from "./utils/logger.js";

const log = createLogger("claude");

// セッション管理: channelId → { sessionId, lastActivity, running, abortController }
const sessions = new Map();

// 許可するツール（git commit/push/rm -rf/sudo は除外）
const ALLOWED_TOOLS = [
  "Read",
  "Write",
  "Edit",
  "Glob",
  "Grep",
  "Bash(npm run *)",
  "Bash(npx *)",
  "Bash(node *)",
  "Bash(cat *)",
  "Bash(ls *)",
  "Bash(find *)",
  "Bash(grep *)",
  "Bash(head *)",
  "Bash(tail *)",
  "Bash(wc *)",
];

// 30分無操作のセッションを自動クリア（5分ごとにチェック）
setInterval(() => {
  const now = Date.now();
  for (const [channelId, session] of sessions) {
    if (!session.running && now - session.lastActivity > SESSION.TIMEOUT_MS) {
      sessions.delete(channelId);
      log.info("auto-cleared idle session", { channelId });
    }
  }
}, SESSION.CLEANUP_INTERVAL_MS);

/**
 * Claude Code SDK を使って指示を実行する
 *
 * @param {string} prompt - 指示内容
 * @param {string} cwd - プロジェクトディレクトリ
 * @param {object} options
 * @param {string} options.channelId - Discordチャンネル ID
 * @param {number} options.timeout - タイムアウト（ms、デフォルト10分）
 * @returns {Promise<{success: boolean, output: string, error?: string, costUsd?: number, numTurns?: number}>}
 */
export async function runClaude(prompt, cwd, options = {}) {
  const { channelId, timeout = CLAUDE.TIMEOUT_MS, _retried = false } = options;

  log.info("execution started", { cwd, prompt: prompt.substring(0, 80) });

  // セッション取得 or 新規作成
  let session = sessions.get(channelId);
  if (!session) {
    session = {
      sessionId: null,
      lastActivity: Date.now(),
      running: false,
      abortController: null,
    };
    sessions.set(channelId, session);
  }

  // 同時実行防止
  if (session.running) {
    return { success: false, output: "", error: "前のタスクがまだ実行中です" };
  }

  session.running = true;
  session.lastActivity = Date.now();
  session.abortController = new AbortController();

  // タイムアウト制御
  const timer = setTimeout(() => {
    session.abortController?.abort();
  }, timeout);

  try {
    const queryOptions = {
      allowedTools: ALLOWED_TOOLS,
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      cwd,
      maxTurns: CLAUDE.MAX_TURNS,
      abortController: session.abortController,
    };

    // 既存セッションがあれば resume
    if (session.sessionId) {
      queryOptions.resume = session.sessionId;
      log.info("resuming session", { sessionId: session.sessionId });
    }

    const result = query({ prompt, options: queryOptions });

    let output = "";
    let costUsd = 0;
    let numTurns = 0;

    for await (const message of result) {
      // セッションIDを取得
      if (message.type === "system" && message.subtype === "init") {
        session.sessionId = message.session_id;
        log.info("session initialized", { sessionId: session.sessionId });
      }

      // 最終結果
      if (message.type === "result") {
        session.sessionId = message.session_id;
        costUsd = message.total_cost_usd || 0;
        numTurns = message.num_turns || 0;

        if (message.subtype === "success") {
          output = message.result || output;
        } else {
          return {
            success: false,
            output,
            error: message.result || `Stopped: ${message.subtype}`,
            costUsd,
            numTurns,
          };
        }
      }
    }

    return { success: true, output: output.trim(), costUsd, numTurns };
  } catch (e) {
    // Abort（ユーザー中断 or タイムアウト）
    if (e.name === "AbortError" || e.message?.includes("aborted")) {
      return { success: false, output: "", error: "中断されました（ユーザー操作またはタイムアウト）" };
    }

    // セッションが見つからない場合（期限切れなど）→ リセットして1回リトライ
    const msg = (e.message || "").toLowerCase();
    if (!_retried && (msg.includes("no conversation found") || msg.includes("session not found"))) {
      log.warn("stale session, resetting and retrying", { channelId });
      session.sessionId = null;
      session.running = false;
      session.abortController = null;
      clearTimeout(timer);
      return runClaude(prompt, cwd, { ...options, _retried: true });
    }

    log.error("execution error", { error: e.message });
    return { success: false, output: "", error: e.message };
  } finally {
    clearTimeout(timer);
    session.running = false;
    session.lastActivity = Date.now();
    session.abortController = null;
  }
}

/**
 * チャンネルで実行中のタスクを中断
 */
export function abortProcess(channelId) {
  const session = sessions.get(channelId);
  if (session?.running && session.abortController) {
    session.abortController.abort();
    return true;
  }
  return false;
}

/**
 * チャンネルのセッションをリセット
 */
export function resetSession(channelId) {
  const session = sessions.get(channelId);
  if (session?.running) {
    session.abortController?.abort();
  }
  sessions.delete(channelId);
}

/**
 * チャンネルのセッション情報を取得
 */
export function getSessionInfo(channelId) {
  const session = sessions.get(channelId);
  if (!session) return null;
  return {
    sessionId: session.sessionId,
    running: session.running,
    lastActivity: new Date(session.lastActivity).toISOString(),
    idleMinutes: Math.floor((Date.now() - session.lastActivity) / 60000),
  };
}

/**
 * チャンネルで実行中かどうか
 */
export function isRunning(channelId) {
  const session = sessions.get(channelId);
  return session?.running || false;
}

/**
 * 全セッションの実行中タスクを中断（グレースフルシャットダウン用）
 */
export function abortAllSessions() {
  for (const [channelId, session] of sessions) {
    if (session.running && session.abortController) {
      log.info("aborting session for shutdown", { channelId });
      session.abortController.abort();
    }
  }
}

/**
 * アクティブなセッション一覧を取得
 */
export function getActiveSessions() {
  return sessions.values();
}
