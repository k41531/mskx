import "dotenv/config";
import {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  codeBlock,
} from "discord.js";
import {
  runClaude,
  abortProcess,
  resetSession,
  getSessionInfo,
  isRunning,
  abortAllSessions,
  getActiveSessions,
} from "./claude-runner.js";
import * as git from "./git-manager.js";
import projectManager from "./project-manager.js";
import { DISCORD, COLORS, CLAUDE, SHUTDOWN } from "./config.js";

// ============================================================
// 設定
// ============================================================

const ALLOWED_USERS = new Set(
  (process.env.ALLOWED_USER_IDS || "").split(",").map((id) => id.trim())
);

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

// ============================================================
// ユーティリティ
// ============================================================

function isAllowed(userId) {
  return ALLOWED_USERS.has(userId);
}

/**
 * Discordのメッセージ文字数制限に合わせて分割送信
 */
async function sendLong(channel, text, prefix = "") {
  const MAX = DISCORD.MAX_MESSAGE_LENGTH;
  const fullText = prefix + text;

  if (fullText.length <= MAX) {
    await channel.send(codeBlock(fullText));
    return;
  }

  // 分割して送信
  const chunks = [];
  let remaining = text;
  while (remaining.length > 0) {
    chunks.push(remaining.substring(0, MAX));
    remaining = remaining.substring(MAX);
  }

  for (let i = 0; i < chunks.length; i++) {
    const header = chunks.length > 1 ? `[${i + 1}/${chunks.length}]\n` : "";
    await channel.send(codeBlock(header + chunks[i]));
  }
}

/**
 * 確認ボタン付きメッセージを送信
 */
async function sendConfirmation(channel, summary, diffStat) {
  const embed = new EmbedBuilder()
    .setTitle("✅ 実行完了 — コミットしますか？")
    .setDescription(summary.substring(0, DISCORD.MAX_EMBED_DESCRIPTION))
    .addFields({
      name: "変更ファイル",
      value: codeBlock(diffStat.substring(0, DISCORD.MAX_FIELD_VALUE)),
    })
    .setColor(COLORS.SUCCESS)
    .setTimestamp();

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("commit_approve")
      .setLabel("✅ コミット & プッシュ")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId("commit_reject")
      .setLabel("❌ 変更を破棄")
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId("commit_hold")
      .setLabel("🔄 保留（次の指示を待つ）")
      .setStyle(ButtonStyle.Secondary)
  );

  await channel.send({ embeds: [embed], components: [row] });
}

// ============================================================
// コマンドハンドラ
// ============================================================

const COMMANDS = {
  "!help": handleHelp,
  "!register": handleRegister,
  "!unregister": handleUnregister,
  "!projects": handleProjects,
  "!status": handleStatus,
  "!log": handleLog,
  "!diff": handleDiff,
  "!commit": handleManualCommit,
  "!discard": handleDiscard,
  "!abort": handleAbort,
  "!reset": handleReset,
  "!session": handleSession,
};

async function handleHelp(message) {
  const embed = new EmbedBuilder()
    .setTitle("🤖 Discord Claude Dev — コマンド一覧")
    .setDescription("Discordからコードを書かせるBotです")
    .addFields(
      {
        name: "📁 プロジェクト管理",
        value: [
          "`!register <名前> <パス>` — チャンネルにプロジェクトを登録",
          "`!unregister` — チャンネルの登録を解除",
          "`!projects` — 登録済みプロジェクト一覧",
        ].join("\n"),
      },
      {
        name: "💻 開発",
        value: [
          "**メッセージを送るだけ** — Claude Code が実行",
          "`!abort` — 実行中のタスクを中断",
        ].join("\n"),
      },
      {
        name: "📝 Git操作",
        value: [
          "`!status` — git status",
          "`!diff` — 変更差分を表示",
          "`!log` — 直近のコミット一覧",
          "`!commit <メッセージ>` — 手動コミット",
          "`!discard` — 未コミットの変更を破棄",
        ].join("\n"),
      },
      {
        name: "🔄 セッション管理",
        value: [
          "`!reset` — セッションをリセット（会話履歴クリア）",
          "`!session` — 現在のセッション情報を表示",
        ].join("\n"),
      }
    )
    .setColor(COLORS.PRIMARY);

  await message.reply({ embeds: [embed] });
}

async function handleRegister(message) {
  const args = message.content.replace("!register", "").trim().split(/\s+/);
  if (args.length < 2) {
    await message.reply("使い方: `!register <プロジェクト名> <パス>`");
    return;
  }
  const [name, projectPath] = args;
  try {
    const project = projectManager.register(
      message.channel.id,
      name,
      projectPath
    );
    await message.reply(
      `✅ プロジェクト **${project.name}** を登録しました\nパス: \`${project.path}\``
    );
  } catch (e) {
    await message.reply(`❌ 登録失敗: ${e.message}`);
  }
}

async function handleUnregister(message) {
  projectManager.unregister(message.channel.id);
  await message.reply("✅ このチャンネルのプロジェクト登録を解除しました");
}

async function handleProjects(message) {
  const projects = projectManager.list();
  if (projects.length === 0) {
    await message.reply("登録されたプロジェクトはありません");
    return;
  }
  const list = projects
    .map((p) => `• **${p.name}** — \`${p.path}\` (<#${p.channelId}>)`)
    .join("\n");
  await message.reply(`📁 **登録済みプロジェクト**\n${list}`);
}

async function handleStatus(message) {
  const project = projectManager.get(message.channel.id);
  if (!project) {
    await message.reply("このチャンネルにプロジェクトが登録されていません。`!register` で登録してください");
    return;
  }
  try {
    const branch = git.getCurrentBranch(project.path);
    const files = git.getStatus(project.path);
    const statusText =
      files.length === 0
        ? "クリーン（変更なし）"
        : files.map((f) => `${f.status} ${f.file}`).join("\n");
    await message.reply(
      `📊 **${project.name}** (${branch})\n${codeBlock(statusText)}`
    );
  } catch (e) {
    await message.reply(`❌ エラー: ${e.message}`);
  }
}

async function handleLog(message) {
  const project = projectManager.get(message.channel.id);
  if (!project) {
    await message.reply("プロジェクトが登録されていません");
    return;
  }
  try {
    const logs = git.getRecentLogs(project.path);
    await message.reply(`📜 **直近のコミット**\n${codeBlock(logs)}`);
  } catch (e) {
    await message.reply(`❌ エラー: ${e.message}`);
  }
}

async function handleDiff(message) {
  const project = projectManager.get(message.channel.id);
  if (!project) {
    await message.reply("プロジェクトが登録されていません");
    return;
  }
  try {
    const diff = git.getDiff(project.path);
    await sendLong(message.channel, diff);
  } catch (e) {
    await message.reply(`❌ エラー: ${e.message}`);
  }
}

async function handleManualCommit(message) {
  const project = projectManager.get(message.channel.id);
  if (!project) {
    await message.reply("プロジェクトが登録されていません");
    return;
  }
  const commitMessage =
    message.content.replace("!commit", "").trim() || "Manual commit";
  try {
    const result = git.commitAndPush(project.path, commitMessage);
    await message.reply(result.success ? `✅ ${result.message}` : `⚠️ ${result.message}`);
  } catch (e) {
    await message.reply(`❌ エラー: ${e.message}`);
  }
}

async function handleDiscard(message) {
  const project = projectManager.get(message.channel.id);
  if (!project) {
    await message.reply("プロジェクトが登録されていません");
    return;
  }
  try {
    git.discardChanges(project.path);
    await message.reply("🗑️ 未コミットの変更をすべて破棄しました");
  } catch (e) {
    await message.reply(`❌ エラー: ${e.message}`);
  }
}

async function handleAbort(message) {
  const aborted = abortProcess(message.channel.id);
  if (aborted) {
    await message.reply("⏹️ 中断をリクエストしました");
  } else {
    await message.reply("実行中のタスクはありません");
  }
}

async function handleReset(message) {
  resetSession(message.channel.id);
  await message.reply("🔄 セッションをリセットしました。次のメッセージから新しい会話が始まります");
}

async function handleSession(message) {
  const info = getSessionInfo(message.channel.id);
  if (!info) {
    await message.reply("このチャンネルにアクティブなセッションはありません");
    return;
  }

  const embed = new EmbedBuilder()
    .setTitle("🔄 セッション情報")
    .addFields(
      { name: "Session ID", value: info.sessionId || "(未開始)", inline: true },
      { name: "ステータス", value: info.running ? "実行中" : "待機中", inline: true },
      { name: "アイドル時間", value: `${info.idleMinutes} 分`, inline: true },
      { name: "最終アクティビティ", value: info.lastActivity, inline: false },
    )
    .setColor(COLORS.PRIMARY);

  await message.reply({ embeds: [embed] });
}

// ============================================================
// Claude Code 実行（メイン処理）
// ============================================================

async function handleClaudeRequest(message) {
  const project = projectManager.get(message.channel.id);
  if (!project) {
    await message.reply(
      "このチャンネルにプロジェクトが登録されていません。\n`!register <名前> <パス>` で登録してください"
    );
    return;
  }

  // 同時実行を防止
  if (isRunning(message.channel.id)) {
    await message.reply("⏳ 前のタスクがまだ実行中です。`!abort` で中断できます");
    return;
  }

  // 実行中リアクション
  await message.react("⏳");

  try {
    console.log(`[Claude] 実行開始: project=${project.name}, path=${project.path}`);
    const result = await runClaude(message.content, project.path, {
      timeout: CLAUDE.TIMEOUT_MS,
      channelId: message.channel.id,
    });

    console.log(`[Claude] 実行完了: success=${result.success}, output=${result.output?.length || 0}文字, cost=$${result.costUsd?.toFixed(4) || 0}, turns=${result.numTurns || 0}`);
    if (result.error) console.log(`[Claude] エラー: ${result.error.substring(0, DISCORD.MAX_LOG_DISPLAY)}`);

    // 完了リアクション
    await message.reactions.removeAll().catch(() => {});
    await message.react(result.success ? "✅" : "❌");

    if (!result.success && result.error) {
      await message.reply(`❌ **エラー**\n${codeBlock(result.error.substring(0, DISCORD.MAX_ERROR_DISPLAY))}`);
      return;
    }

    // 出力を送信
    if (result.output) {
      await sendLong(message.channel, result.output);
    }

    // 変更があればコミット確認（gitリポジトリの場合のみ）
    if (git.isGitRepo(project.path)) {
      const files = git.getStatus(project.path);
      if (files.length > 0) {
        const diffStat = git.getDiffStat(project.path);
        const summary =
          result.output.substring(0, DISCORD.MAX_SUMMARY_DISPLAY) || "Claude Code による変更";
        await sendConfirmation(message.channel, summary, diffStat);
      } else {
        await message.channel.send("ℹ️ ファイルの変更はありませんでした");
      }
    }
  } catch (e) {
    await message.reactions.removeAll().catch(() => {});
    await message.react("💥");
    await message.reply(`💥 予期しないエラー: ${e.message}`);
  }
}

// ============================================================
// イベントハンドラ
// ============================================================

client.on("messageCreate", async (message) => {
  // Bot自身のメッセージは無視
  if (message.author.bot) return;

  console.log(`[Message] ${message.author.tag} (${message.author.id}): ${message.content.substring(0, 100)}`);

  // 許可ユーザーチェック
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

// ボタンインタラクション（コミット確認）
client.on("interactionCreate", async (interaction) => {
  if (!interaction.isButton()) return;
  if (!isAllowed(interaction.user.id)) {
    await interaction.reply({
      content: "権限がありません",
      ephemeral: true,
    });
    return;
  }

  const project = projectManager.get(interaction.channel.id);
  if (!project) {
    await interaction.reply({
      content: "プロジェクトが見つかりません",
      ephemeral: true,
    });
    return;
  }

  switch (interaction.customId) {
    case "commit_approve": {
      try {
        // コミットメッセージをClaude Codeに生成させる（シンプルに差分から）
        const diffStat = git.getDiffStat(project.path);
        const commitMsg = `feat: update via Discord Claude Dev\n\n${diffStat.substring(0, DISCORD.MAX_COMMIT_DIFF_DISPLAY)}`;
        const result = git.commitAndPush(project.path, commitMsg);
        const icon = result.success ? (result.pushed === false ? "⚠️" : "✅") : "⚠️";
        await interaction.update({
          content: result.success
            ? `${icon} **コミット完了**\n${codeBlock(result.message)}`
            : `⚠️ ${result.message}`,
          embeds: [],
          components: [],
        });
      } catch (e) {
        await interaction.update({
          content: `❌ コミット失敗: ${e.message}`,
          embeds: [],
          components: [],
        });
      }
      break;
    }

    case "commit_reject": {
      try {
        git.discardChanges(project.path);
        await interaction.update({
          content: "🗑️ 変更を破棄しました",
          embeds: [],
          components: [],
        });
      } catch (e) {
        await interaction.update({
          content: `❌ 破棄失敗: ${e.message}`,
          embeds: [],
          components: [],
        });
      }
      break;
    }

    case "commit_hold": {
      await interaction.update({
        content: "🔄 変更を保留中 — 次の指示を送るか、`!commit` / `!discard` で操作できます",
        embeds: [],
        components: [],
      });
      break;
    }
  }
});

// ============================================================
// 起動
// ============================================================

client.once("ready", () => {
  console.log(`✅ Bot起動完了: ${client.user.tag}`);
  console.log(`許可ユーザー: ${[...ALLOWED_USERS].join(", ")}`);

  const projects = projectManager.list();
  if (projects.length > 0) {
    console.log("登録済みプロジェクト:");
    projects.forEach((p) => console.log(`  - ${p.name}: ${p.path}`));
  } else {
    console.log(
      "プロジェクト未登録。Discordで !register <名前> <パス> を実行してください"
    );
  }

  // ランチャーに起動完了を通知
  if (process.send) {
    process.send({ type: "ready" });
  }
});

// ============================================================
// グレースフルシャットダウン
// ============================================================

async function gracefulShutdown(reason) {
  console.log(`[Shutdown] 開始: ${reason}`);

  // 新規メッセージ受付を停止
  client.removeAllListeners("messageCreate");
  client.removeAllListeners("interactionCreate");

  // 実行中の全Claudeタスクを中断
  abortAllSessions();

  // タスク終了を最大5秒待機
  const start = Date.now();
  while (Date.now() - start < SHUTDOWN.WAIT_TIMEOUT_MS) {
    if (![...getActiveSessions()].some((s) => s.running)) break;
    await new Promise((r) => setTimeout(r, SHUTDOWN.POLL_INTERVAL_MS));
  }

  // Discord接続を切断
  console.log("[Shutdown] Discord切断中...");
  await client.destroy();

  console.log("[Shutdown] 完了");
  process.exit(0);
}

// ランチャーからのシャットダウン要求 (IPC)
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
