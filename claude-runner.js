import { query, createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod/v4";
import { CLAUDE, SESSION, QUESTION } from "./config.js";
import { askQuestion, cancelPendingQuestion } from "./question-bridge.js";
import { loadSessions, saveSessions } from "./session-store.js";
import createLogger from "./utils/logger.js";

const log = createLogger("claude");

// セッション管理: contextId → { sessionId, lastActivity, running, abortController }
// contextId = スレッド内ならスレッドID、チャンネル直下ならチャンネルID
// 起動時にディスクから復元し、ランタイム専用フィールドを付与
const persisted = loadSessions(SESSION.TIMEOUT_MS);
const sessions = new Map();
for (const [contextId, data] of persisted) {
  sessions.set(contextId, {
    sessionId: data.sessionId,
    lastActivity: data.lastActivity,
    running: false,
    abortController: null,
  });
}

/** 起動時に復元されたセッション数（クラッシュ復旧の判定に使用） */
export const restoredSessionCount = persisted.size;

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
  "mcp__discord__ask_user",
];

// 30分無操作のセッションを自動クリア（5分ごとにチェック）
setInterval(() => {
  const now = Date.now();
  let changed = false;
  for (const [contextId, session] of sessions) {
    if (!session.running && now - session.lastActivity > SESSION.TIMEOUT_MS) {
      sessions.delete(contextId);
      log.info("auto-cleared idle session", { contextId });
      changed = true;
    }
  }
  if (changed) {
    saveSessions(sessions);
  }
}, SESSION.CLEANUP_INTERVAL_MS);

/**
 * ツール使用の表示用詳細を生成
 */
function formatToolDetail(toolName, input) {
  let detail = input?.file_path || input?.pattern || input?.command || input?.url || "";
  if (detail) {
    if (detail.length > 100) {
      detail = detail.substring(0, 97) + "...";
    }
    return `🔧 ${toolName}: ${detail}`;
  }
  return `🔧 ${toolName}`;
}

/**
 * Claude Code SDK を使って指示を実行する
 *
 * @param {string} prompt - 指示内容
 * @param {string} cwd - プロジェクトディレクトリ
 * @param {object} options
 * @param {string} options.contextId - セッション管理用ID（スレッドID or チャンネルID）
 * @param {import('discord.js').TextBasedChannel} [options.channel] - 応答先チャンネル/スレッド（質問機能用）
 * @param {number} options.timeout - タイムアウト（ms、デフォルト10分）
 * @param {function} [options.onProgress] - ストリーミング進捗コールバック
 *   呼び出し形式: onProgress({ type: "assistant", text }) または onProgress({ type: "tool", summary })
 * @returns {Promise<{success: boolean, output: string, error?: string, costUsd?: number, numTurns?: number}>}
 */
export async function runClaude(prompt, cwd, options = {}) {
  const { contextId, channel, timeout = CLAUDE.TIMEOUT_MS, onProgress, _retried = false } = options;

  log.info("execution started", { cwd, prompt: prompt.substring(0, 80) });

  // セッション取得 or 新規作成
  let session = sessions.get(contextId);
  if (!session) {
    session = {
      sessionId: null,
      lastActivity: Date.now(),
      running: false,
      abortController: null,
    };
    sessions.set(contextId, session);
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
    // Discord チャンネルがあれば ask_user ツール付き MCP サーバーを作成
    let mcpServers;
    if (channel) {
      const discordMcp = createSdkMcpServer({
        name: "discord",
        tools: [
          tool(
            "ask_user",
            "Discordのユーザーに質問を送信し、回答を待つ。追加情報や確認が必要な場合に使用。",
            { question: z.string().describe("ユーザーへの質問内容") },
            async ({ question }) => {
              try {
                const answer = await askQuestion(channel, question);
                return { content: [{ type: "text", text: answer }] };
              } catch (err) {
                return {
                  content: [{ type: "text", text: `質問の送信に失敗: ${err.message}` }],
                  isError: true,
                };
              }
            }
          ),
        ],
      });
      mcpServers = { discord: discordMcp };
    }

    const queryOptions = {
      allowedTools: ALLOWED_TOOLS,
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      cwd,
      maxTurns: CLAUDE.MAX_TURNS,
      abortController: session.abortController,
      ...(mcpServers && { mcpServers }),
      ...(channel && {
        systemPrompt: {
          type: "preset",
          preset: "claude_code",
          append: "mcp__discord__ask_user ツールを使ってユーザーに質問できます。不明点や確認が必要な場合に使用してください。不要な質問は避けてください。",
        },
      }),
      env: {
        ...process.env,
        CLAUDE_CODE_STREAM_CLOSE_TIMEOUT: String(QUESTION.TIMEOUT_MS + 30000),
      },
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
        saveSessions(sessions);
        log.info("session initialized", { sessionId: session.sessionId });
      }

      // ストリーミング: Claudeのテキスト応答 + ツール使用
      if (message.type === "assistant" && onProgress) {
        const content = message.message?.content || [];

        // ツール使用ブロックを検出して通知
        for (const block of content) {
          if (block.type === "tool_use") {
            const detail = formatToolDetail(block.name, block.input);
            await onProgress({ type: "tool", summary: detail });
          }
        }

        // テキスト応答を通知
        const textParts = content
          .filter((block) => block.type === "text")
          .map((block) => block.text);
        const text = textParts.join("\n");
        if (text) {
          await onProgress({ type: "assistant", text });
        }
      }

      // ストリーミング: ツール使用サマリー
      if (message.type === "tool_use_summary" && onProgress) {
        await onProgress({ type: "tool", summary: message.summary });
      }

      // 最終結果
      if (message.type === "result") {
        if (session.sessionId !== message.session_id) {
          session.sessionId = message.session_id;
          saveSessions(sessions);
        } else {
          session.sessionId = message.session_id;
        }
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
      log.warn("stale session, resetting and retrying", { contextId });
      session.sessionId = null;
      saveSessions(sessions);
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
    // 未回答の質問があればキャンセル
    if (contextId) {
      cancelPendingQuestion(contextId);
    }
  }
}

/**
 * 実行中のタスクを中断
 */
export function abortProcess(contextId) {
  const session = sessions.get(contextId);
  if (session?.running && session.abortController) {
    session.abortController.abort();
    return true;
  }
  return false;
}

/**
 * セッションをリセット
 */
export function resetSession(contextId) {
  const session = sessions.get(contextId);
  if (session?.running) {
    session.abortController?.abort();
  }
  sessions.delete(contextId);
  saveSessions(sessions);
}

/**
 * セッション情報を取得
 */
export function getSessionInfo(contextId) {
  const session = sessions.get(contextId);
  if (!session) return null;
  return {
    sessionId: session.sessionId,
    running: session.running,
    lastActivity: new Date(session.lastActivity).toISOString(),
    idleMinutes: Math.floor((Date.now() - session.lastActivity) / 60000),
  };
}

/**
 * 実行中かどうか
 */
export function isRunning(contextId) {
  const session = sessions.get(contextId);
  return session?.running || false;
}

/**
 * 全セッションの実行中タスクを中断（グレースフルシャットダウン用）
 */
export function abortAllSessions() {
  for (const [contextId, session] of sessions) {
    if (session.running && session.abortController) {
      log.info("aborting session for shutdown", { contextId });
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
