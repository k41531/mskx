import "dotenv/config";
import { Client, GatewayIntentBits } from "discord.js";
import { COMMANDS } from "./handlers/commands.js";
import { handleInteraction } from "./handlers/interactions.js";
import { handleClaudeRequest } from "./handlers/claude-request.js";
import { isAllowed, getAllowedUsers } from "./utils/permissions.js";
import { abortAllSessions, abortProcess, getActiveSessions } from "./claude-runner.js";
import { hasPendingQuestion, handleReply, cancelAllPendingQuestions } from "./question-bridge.js";
import projectManager from "./project-manager.js";
import { SHUTDOWN } from "./config.js";
import createLogger from "./utils/logger.js";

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
  if (hasPendingQuestion(message.channel.id)) {
    if (content === "!abort") {
      log.info("abort during question", { channelId: message.channel.id });
      abortProcess(message.channel.id);
      await message.reply("⏹️ 中断をリクエストしました");
      return;
    }
    log.info("question reply", { channelId: message.channel.id, content: content.substring(0, 80) });
    handleReply(message.channel.id, content);
    await message.react("✅").catch(() => {});
    return;
  }

  // コマンド処理
  const commandKey = Object.keys(COMMANDS).find((cmd) =>
    content.startsWith(cmd)
  );
  if (commandKey) {
    log.info("command", { command: commandKey });
    await COMMANDS[commandKey](message);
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

client.once("ready", () => {
  log.info("bot ready", { tag: client.user.tag, allowedUsers: getAllowedUsers() });

  const projects = projectManager.list();
  if (projects.length > 0) {
    projects.forEach((p) => log.info("registered project", { name: p.name, path: p.path }));
  } else {
    log.info("no projects registered");
  }

  if (process.send) {
    process.send({ type: "ready" });
  }
});

// ============================================================
// グレースフルシャットダウン
// ============================================================

async function gracefulShutdown(reason) {
  log.info("shutdown started", { reason });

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
  process.exit(0);
}

process.on("message", (msg) => {
  if (msg?.type === "shutdown") {
    gracefulShutdown("ランチャーからの再起動要求");
  }
});

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));

// ============================================================
// 起動
// ============================================================

client.login(process.env.DISCORD_TOKEN);
