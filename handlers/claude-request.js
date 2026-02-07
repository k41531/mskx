import { codeBlock } from "discord.js";
import { runClaude, isRunning } from "../claude-runner.js";
import * as git from "../git-manager.js";
import projectManager from "../project-manager.js";
import { sendLong, sendConfirmation } from "../utils/discord.js";
import { CLAUDE, DISCORD } from "../config.js";
import createLogger from "../utils/logger.js";

const log = createLogger("claude-request");

// チャンネルごとに最後のプロンプトを保持（コミットメッセージ生成用）
const lastPrompts = new Map();

/**
 * チャンネルの最後のプロンプトを取得
 * @param {string} channelId
 * @returns {string|null}
 */
export function getLastPrompt(channelId) {
  return lastPrompts.get(channelId) || null;
}

/**
 * チャンネルの最後のプロンプトをクリア
 * @param {string} channelId
 */
export function clearLastPrompt(channelId) {
  lastPrompts.delete(channelId);
}

export async function handleClaudeRequest(message) {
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

  // プロンプトを保持（コミットメッセージ生成用）
  lastPrompts.set(message.channel.id, message.content);

  try {
    log.info("execution started", { project: project.name, path: project.path });
    const result = await runClaude(message.content, project.path, {
      timeout: CLAUDE.TIMEOUT_MS,
      channelId: message.channel.id,
      channel: message.channel,
    });

    log.info("execution completed", { success: result.success, outputLength: result.output?.length || 0, costUsd: result.costUsd || 0, numTurns: result.numTurns || 0 });
    if (result.error) log.warn("execution error", { error: result.error.substring(0, DISCORD.MAX_LOG_DISPLAY) });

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
