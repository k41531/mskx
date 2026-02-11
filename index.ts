import "dotenv/config";
import { Client, GatewayIntentBits } from "discord.js";
import { COMMANDS } from "./discord/commands.ts";
import { handleInteraction } from "./discord/interactions.ts";
import { handleClaudeRequest, executeClaudeTask } from "./discord/claude-request.ts";
import { isAllowed, getAllowedUsers } from "./utils/permissions.ts";
import { abortAllSessions, abortProcess, getActiveSessions, getInterruptedSessions, restoredSessionCount } from "./agent/runner.ts";
import { hasPendingQuestion, handleReply, cancelAllPendingQuestions } from "./discord/question-bridge.ts";
import { getContextId } from "./discord/adapter.ts";
import projectManager from "./project-manager.ts";
import { SHUTDOWN, NOTIFY } from "./config.ts";
import { acquireLock, releaseLock } from "./utils/pid-lock.ts";
import createLogger from "./utils/logger.ts";

const BOT_LOCK_PATH = new URL(".bot.pid", import.meta.url).pathname;

const log = createLogger("bot");

// ============================================================
// Discord Client
// ============================================================

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

// ============================================================
// イベントハンドラ
// ============================================================

client.on("messageCreate", async (message) => {
  if (message.author.bot) return;

  log.info("message received", { user: message.author.tag, userId: message.author.id, content: message.content.substring(0, 100) });

  if (!isAllowed(message.author.id)) {
    log.info("unauthorized user", { userId: message.author.id });
    return;
  }

  const content = message.content.trim();

  // 未回答の質問がある場合 → 回答として処理（!abort は例外として中断を許可）
  const contextId = getContextId(message);
  if (hasPendingQuestion(contextId)) {
    if (content === "!abort") {
      log.info("abort during question", { contextId });
      abortProcess(contextId);
      await message.reply("⏹️ 中断をリクエストしました");
      return;
    }
    log.info("question reply", { contextId, content: content.substring(0, 80) });
    handleReply(contextId, content);
    await message.react("✅").catch(() => {});
    return;
  }

  // コマンド処理
  const commandKey = Object.keys(COMMANDS).find((cmd) =>
    content.startsWith(cmd)
  );
  if (commandKey) {
    log.info("command", { command: commandKey });
    try {
      await COMMANDS[commandKey](message);
    } catch (e) {
      log.error("command failed", { command: commandKey, error: (e as Error).message });
      await message.reply("❌ コマンドの実行中にエラーが発生しました").catch(() => {});
    }
    return;
  }

  // それ以外はClaude Codeへの指示として扱う
  if (content.length > 0) {
    log.info("claude request", { content: content.substring(0, 80) });
    await handleClaudeRequest(message);
  }
});

client.on("interactionCreate", handleInteraction);

// ============================================================
// 起動
// ============================================================

client.once("ready", async () => {
  log.info("bot ready", { tag: client.user!.tag, allowedUsers: getAllowedUsers() });

  const projects = projectManager.list();
  if (projects.length > 0) {
    projects.forEach((p) => log.info("registered project", { name: p.name, path: p.path }));
  } else {
    log.info("no projects registered");
  }

  if (process.send) {
    process.send({ type: "ready" });
  }

  // 起動通知
  if (NOTIFY.CHANNEL_ID) {
    try {
      const ch = await client.channels.fetch(NOTIFY.CHANNEL_ID);
      if (ch?.isSendable()) {
        const isCrashRecovery = restoredSessionCount > 0;
        const msg = isCrashRecovery
          ? `🔄 クラッシュから復旧しました（復元セッション: ${restoredSessionCount}件）`
          : "✅ Bot が起動しました";
        await ch.send(msg);
        log.info("startup notification sent", { isCrashRecovery, restoredSessionCount });
      }
    } catch (e) {
      log.warn("failed to send startup notification", { error: (e as Error).message });
    }
  }

  // クラッシュ時に中断されたタスクを自動再実行
  const interrupted = getInterruptedSessions();
  for (const { contextId, session } of interrupted) {
    const task = session.interrupted!;
    log.info("resuming interrupted task", { contextId, prompt: task.prompt.substring(0, 80) });

    // バックグラウンドで再実行（起動をブロックしない）
    (async () => {
      try {
        // スレッド/チャンネルとメッセージを取得
        const channel = await client.channels.fetch(task.channelId);
        if (!channel?.isSendable()) {
          log.warn("interrupted task channel not found or not sendable", { channelId: task.channelId });
          return;
        }

        // 元メッセージにリアクションを付け直す
        let originalMessage;
        try {
          if ("messages" in channel) {
            originalMessage = await channel.messages.fetch(task.messageId);
            await originalMessage.react("⏳");
          }
        } catch {
          log.warn("could not fetch original message for reaction", { messageId: task.messageId });
        }

        // プロジェクト解決
        const projectChannelId = channel.isThread() ? channel.parentId! : channel.id;
        const project = projectManager.get(projectChannelId);
        if (!project) {
          log.warn("interrupted task project not found", { projectChannelId });
          await channel.send("❌ 中断されたタスクの復旧に失敗しました（プロジェクトが見つかりません）");
          return;
        }

        await channel.send("🔄 中断されたタスクを再開しています...");

        await executeClaudeTask({
          prompt: task.prompt,
          project,
          contextId,
          channel,
          originalMessage,
          messageId: task.messageId,
          channelId: task.channelId,
        });
      } catch (e) {
        log.error("failed to resume interrupted task", { contextId, error: (e as Error).message });
      }
    })();
  }
});

// ============================================================
// グレースフルシャットダウン
// ============================================================

async function gracefulShutdown(reason: string): Promise<void> {
  log.info("shutdown started", { reason });

  // シャットダウン通知
  if (NOTIFY.CHANNEL_ID) {
    try {
      const ch = await client.channels.fetch(NOTIFY.CHANNEL_ID);
      if (ch?.isSendable()) {
        await ch.send(`⏹️ Bot をシャットダウンしています（理由: ${reason}）`);
      }
    } catch (_) {
      // 通知失敗は無視（シャットダウンを妨げない）
    }
  }

  client.removeAllListeners("messageCreate");
  client.removeAllListeners("interactionCreate");

  cancelAllPendingQuestions();
  abortAllSessions();

  const start = Date.now();
  while (Date.now() - start < SHUTDOWN.WAIT_TIMEOUT_MS) {
    if (![...getActiveSessions()].some((s) => s.running)) break;
    await new Promise((r) => setTimeout(r, SHUTDOWN.POLL_INTERVAL_MS));
  }

  log.info("disconnecting discord");
  await client.destroy();

  log.info("shutdown complete");
  releaseLock(BOT_LOCK_PATH);
  process.exit(0);
}

process.on("message", (msg: unknown) => {
  if (msg && typeof msg === "object" && (msg as Record<string, unknown>).type === "shutdown") {
    gracefulShutdown("ランチャーからの再起動要求");
  }
});

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));
process.on("exit", () => releaseLock(BOT_LOCK_PATH));

// ============================================================
// 起動
// ============================================================

acquireLock(BOT_LOCK_PATH);
client.login(process.env.DISCORD_TOKEN);
