import "dotenv/config";
import { Client, GatewayIntentBits } from "discord.js";
import { COMMANDS } from "./handlers/commands.js";
import { handleInteraction } from "./handlers/interactions.js";
import { handleClaudeRequest } from "./handlers/claude-request.js";
import { isAllowed, getAllowedUsers } from "./utils/permissions.js";
import { abortAllSessions, getActiveSessions } from "./claude-runner.js";
import projectManager from "./project-manager.js";
import { SHUTDOWN } from "./config.js";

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

  console.log(`[Message] ${message.author.tag} (${message.author.id}): ${message.content.substring(0, 100)}`);

  if (!isAllowed(message.author.id)) {
    console.log(`[Message] ユーザー ${message.author.id} は許可リストにありません`);
    return;
  }

  const content = message.content.trim();

  // コマンド処理
  const commandKey = Object.keys(COMMANDS).find((cmd) =>
    content.startsWith(cmd)
  );
  if (commandKey) {
    console.log(`[Command] ${commandKey}`);
    await COMMANDS[commandKey](message);
    return;
  }

  // それ以外はClaude Codeへの指示として扱う
  if (content.length > 0) {
    console.log(`[Claude] リクエスト受信: ${content.substring(0, 80)}`);
    await handleClaudeRequest(message);
  }
});

client.on("interactionCreate", handleInteraction);

// ============================================================
// 起動
// ============================================================

client.once("ready", () => {
  console.log(`✅ Bot起動完了: ${client.user.tag}`);
  console.log(`許可ユーザー: ${getAllowedUsers().join(", ")}`);

  const projects = projectManager.list();
  if (projects.length > 0) {
    console.log("登録済みプロジェクト:");
    projects.forEach((p) => console.log(`  - ${p.name}: ${p.path}`));
  } else {
    console.log(
      "プロジェクト未登録。Discordで !register <名前> <パス> を実行してください"
    );
  }

  if (process.send) {
    process.send({ type: "ready" });
  }
});

// ============================================================
// グレースフルシャットダウン
// ============================================================

async function gracefulShutdown(reason) {
  console.log(`[Shutdown] 開始: ${reason}`);

  client.removeAllListeners("messageCreate");
  client.removeAllListeners("interactionCreate");

  abortAllSessions();

  const start = Date.now();
  while (Date.now() - start < SHUTDOWN.WAIT_TIMEOUT_MS) {
    if (![...getActiveSessions()].some((s) => s.running)) break;
    await new Promise((r) => setTimeout(r, SHUTDOWN.POLL_INTERVAL_MS));
  }

  console.log("[Shutdown] Discord切断中...");
  await client.destroy();

  console.log("[Shutdown] 完了");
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
