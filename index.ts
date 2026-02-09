import "dotenv/config";
import { Client, GatewayIntentBits } from "discord.js";
import { COMMANDS } from "./handlers/commands.ts";
import { handleInteraction } from "./handlers/interactions.ts";
import { handleClaudeRequest } from "./handlers/claude-request.ts";
import { isAllowed, getAllowedUsers } from "./utils/permissions.ts";
import { abortAllSessions, abortProcess, getActiveSessions, getInterruptedSessions, restoredSessionCount, runClaude } from "./claude-runner.ts";
import { hasPendingQuestion, handleReply, cancelAllPendingQuestions } from "./question-bridge.ts";
import { getContextId } from "./utils/context.ts";
import projectManager from "./project-manager.ts";
import { SHUTDOWN, NOTIFY, CLAUDE, DISCORD, THREAD } from "./config.ts";
import { codeBlock } from "discord.js";
import { sendConfirmation, StreamingDisplay } from "./utils/discord.ts";
import * as git from "./git-manager.ts";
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

        const streaming = new StreamingDisplay(channel);
        const result = await runClaude(task.prompt, project.path, {
          timeout: CLAUDE.TIMEOUT_MS,
          contextId,
          channel,
          messageId: task.messageId,
          channelId: task.channelId,
          onProgress: async (event) => {
            if (event.type === "assistant") {
              streaming.addText(event.text);
            } else if (event.type === "tool") {
              await streaming.addToolUse(event.summary!);
            }
          },
        });

        await streaming.finish();

        // リアクション更新
        if (originalMessage) {
          await originalMessage.reactions.removeAll().catch(() => {});
          await originalMessage.react(result.success ? "✅" : "❌");
        }

        if (!result.success && result.error) {
          await channel.send(`❌ **エラー**\n${codeBlock(result.error.substring(0, DISCORD.MAX_ERROR_DISPLAY))}`);
          return;
        }

        // 変更があればコミット確認
        if (git.isGitRepo(project.path)) {
          const files = git.getStatus(project.path);
          if (files.length > 0) {
            const diffStat = git.getDiffStat(project.path);
            const summary = result.output.substring(0, DISCORD.MAX_SUMMARY_DISPLAY) || "Claude Code による変更";
            await sendConfirmation(channel, summary, diffStat);
          } else {
            await channel.send("ℹ️ ファイルの変更はありませんでした");
          }
        }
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
