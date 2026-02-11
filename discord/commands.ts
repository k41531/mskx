import { EmbedBuilder, codeBlock } from "discord.js";
import type { Message } from "discord.js";
import * as git from "../git.ts";
import projectManager from "../project-manager.ts";
import { abortProcess, resetSession, getSessionInfo, getActiveSessions } from "../agent/runner.ts";
import { sendLong } from "./display.ts";
import { getProjectChannelId, getContextId } from "./adapter.ts";
import { verify } from "../self/safety.ts";
import { COLORS, BOT_ROOT } from "../config.ts";

type CommandHandler = (message: Message) => Promise<void>;

async function handleHelp(message: Message): Promise<void> {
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
          "`!close` — スレッドを閉じる（アーカイブ+ロック）",
        ].join("\n"),
      },
      {
        name: "🛠️ Bot管理",
        value: [
          "`!self` — Bot自身のディレクトリをプロジェクト登録",
          "`!restart` — Botを再起動（テスト・型チェック実行後）",
        ].join("\n"),
      }
    )
    .setColor(COLORS.PRIMARY);

  await message.reply({ embeds: [embed] });
}

async function handleRegister(message: Message): Promise<void> {
  const args = message.content.replace("!register", "").trim().split(/\s+/);
  if (args.length < 2) {
    await message.reply("使い方: `!register <プロジェクト名> <パス>`");
    return;
  }
  const [name, projectPath] = args;
  try {
    const project = projectManager.register(
      getProjectChannelId(message),
      name,
      projectPath
    );
    await message.reply(
      `✅ プロジェクト **${project.name}** を登録しました\nパス: \`${project.path}\``
    );
  } catch (e) {
    await message.reply(`❌ 登録失敗: ${(e as Error).message}`);
  }
}

async function handleUnregister(message: Message): Promise<void> {
  projectManager.unregister(getProjectChannelId(message));
  await message.reply("✅ このチャンネルのプロジェクト登録を解除しました");
}

async function handleProjects(message: Message): Promise<void> {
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

async function handleStatus(message: Message): Promise<void> {
  const project = projectManager.get(getProjectChannelId(message));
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
    await message.reply(`❌ エラー: ${(e as Error).message}`);
  }
}

async function handleLog(message: Message): Promise<void> {
  const project = projectManager.get(getProjectChannelId(message));
  if (!project) {
    await message.reply("プロジェクトが登録されていません");
    return;
  }
  try {
    const logs = git.getRecentLogs(project.path);
    await message.reply(`📜 **直近のコミット**\n${codeBlock(logs)}`);
  } catch (e) {
    await message.reply(`❌ エラー: ${(e as Error).message}`);
  }
}

async function handleDiff(message: Message): Promise<void> {
  const project = projectManager.get(getProjectChannelId(message));
  if (!project) {
    await message.reply("プロジェクトが登録されていません");
    return;
  }
  try {
    const diff = git.getDiff(project.path);
    await sendLong(message.channel as import("discord.js").SendableChannels, diff);
  } catch (e) {
    await message.reply(`❌ エラー: ${(e as Error).message}`);
  }
}

async function handleManualCommit(message: Message): Promise<void> {
  const project = projectManager.get(getProjectChannelId(message));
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
    await message.reply(`❌ エラー: ${(e as Error).message}`);
  }
}

async function handleDiscard(message: Message): Promise<void> {
  const project = projectManager.get(getProjectChannelId(message));
  if (!project) {
    await message.reply("プロジェクトが登録されていません");
    return;
  }
  try {
    git.discardChanges(project.path);
    await message.reply("🗑️ 未コミットの変更をすべて破棄しました");
  } catch (e) {
    await message.reply(`❌ エラー: ${(e as Error).message}`);
  }
}

async function handleAbort(message: Message): Promise<void> {
  const aborted = abortProcess(getContextId(message));
  if (aborted) {
    await message.reply("⏹️ 中断をリクエストしました");
  } else {
    await message.reply("実行中のタスクはありません");
  }
}

async function handleReset(message: Message): Promise<void> {
  resetSession(getContextId(message));
  await message.reply("🔄 セッションをリセットしました。次のメッセージから新しい会話が始まります");
}

async function handleClose(message: Message): Promise<void> {
  const channel = message.channel;
  if (!channel.isThread()) {
    await message.reply("このコマンドはスレッド内でのみ使用できます");
    return;
  }
  resetSession(getContextId(message));
  try {
    await channel.send("🔒 スレッドを閉じました");
    await channel.setLocked(true);
    await channel.setArchived(true);
  } catch (e) {
    await message.reply(`❌ スレッドの閉鎖に失敗しました: ${(e as Error).message}`);
  }
}

async function handleSession(message: Message): Promise<void> {
  const info = getSessionInfo(getContextId(message));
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

async function handleSelf(message: Message): Promise<void> {
  const channelId = getProjectChannelId(message);

  // 既に登録済みの場合はエラー
  const existing = projectManager.get(channelId);
  if (existing) {
    await message.reply(
      `❌ このチャンネルには既にプロジェクト **${existing.name}** が登録されています。\n先に \`!unregister\` で解除してください。`
    );
    return;
  }

  try {
    const branch = git.getCurrentBranch(BOT_ROOT);
    const project = projectManager.register(channelId, "discord-agent", BOT_ROOT, branch);
    await message.reply(
      `✅ Bot自身を登録しました\nプロジェクト: **${project.name}**\nパス: \`${project.path}\`\nブランチ: \`${branch}\`\n\n⚠️ コード変更後は \`!restart\` で再起動してください（自動でテスト・型チェックを実行します）`
    );
  } catch (e) {
    await message.reply(`❌ 登録失敗: ${(e as Error).message}`);
  }
}

async function handleRestart(message: Message): Promise<void> {
  // 実行中タスクの確認
  const activeSessions = [...getActiveSessions()];
  const runningSessions = activeSessions.filter((s) => s.running);
  if (runningSessions.length > 0) {
    await message.reply(
      `❌ 実行中のタスクが ${runningSessions.length} 件あります。すべて完了または \`!abort\` してから再起動してください。`
    );
    return;
  }

  // 自己改善の安全検証
  await message.reply("🔍 テスト・型チェックを実行中...");
  const result = await verify(BOT_ROOT);

  if (!result.passed) {
    const errorSummary = result.errors.slice(0, 3).join("\n");
    await message.reply(
      `❌ 検証失敗 — 再起動を中止しました\n${codeBlock(errorSummary.substring(0, 1500))}`
    );
    return;
  }

  await message.reply("✅ 検証通過。Botを再起動します...");
  // launcher.js がプロセス終了を検知して再起動する
  process.kill(process.pid, "SIGTERM");
}

export const COMMANDS: Record<string, CommandHandler> = {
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
  "!close": handleClose,
  "!self": handleSelf,
  "!restart": handleRestart,
};
