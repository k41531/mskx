import { codeBlock } from "discord.js";
import { runClaude, isRunning } from "../claude-runner.js";
import * as git from "../git-manager.js";
import projectManager from "../project-manager.js";
import { sendConfirmation, StreamingDisplay } from "../utils/discord.js";
import { getProjectChannelId, getContextId, buildThreadName } from "../utils/context.js";
import { CLAUDE, DISCORD, THREAD } from "../config.js";
import createLogger from "../utils/logger.js";

const log = createLogger("claude-request");

// コンテキストごとに最後のプロンプトを保持（コミットメッセージ生成用）
const lastPrompts = new Map();

/**
 * コンテキストの最後のプロンプトを取得
 * @param {string} contextId
 * @returns {string|null}
 */
export function getLastPrompt(contextId) {
  return lastPrompts.get(contextId) || null;
}

/**
 * コンテキストの最後のプロンプトをクリア
 * @param {string} contextId
 */
export function clearLastPrompt(contextId) {
  lastPrompts.delete(contextId);
}

/**
 * スレッドを解決する（チャンネルなら新規作成、スレッドならそのまま返す）
 *
 * @param {import('discord.js').Message} message
 * @returns {Promise<import('discord.js').ThreadChannel>}
 */
async function resolveThread(message) {
  if (message.channel.isThread()) {
    return message.channel;
  }
  return message.startThread({
    name: buildThreadName(message.content),
    autoArchiveDuration: THREAD.AUTO_ARCHIVE_DURATION,
  });
}

export async function handleClaudeRequest(message) {
  const projectChannelId = getProjectChannelId(message);
  const project = projectManager.get(projectChannelId);
  if (!project) {
    await message.reply(
      "このチャンネルにプロジェクトが登録されていません。\n`!register <名前> <パス>` で登録してください"
    );
    return;
  }

  // スレッドを解決（チャンネルなら自動作成、スレッドならそのまま）
  let thread;
  try {
    thread = await resolveThread(message);
  } catch (e) {
    log.error("failed to create thread", { error: e.message });
    await message.reply("❌ スレッドの作成に失敗しました");
    return;
  }

  const contextId = thread.id;

  // 同時実行を防止
  if (isRunning(contextId)) {
    await thread.send("⏳ 前のタスクがまだ実行中です。`!abort` で中断できます");
    return;
  }

  // 実行中リアクション
  await message.react("⏳");

  // プロンプトを保持（コミットメッセージ生成用）
  lastPrompts.set(contextId, message.content);

  const streaming = new StreamingDisplay(thread);

  try {
    log.info("execution started", { project: project.name, path: project.path, contextId });
    const result = await runClaude(message.content, project.path, {
      timeout: CLAUDE.TIMEOUT_MS,
      contextId,
      channel: thread,
      onProgress: async (event) => {
        if (event.type === "assistant") {
          streaming.addText(event.text);
        } else if (event.type === "tool") {
          await streaming.addToolUse(event.summary);
        }
      },
    });

    await streaming.finish();

    log.info("execution completed", { success: result.success, outputLength: result.output?.length || 0, costUsd: result.costUsd || 0, numTurns: result.numTurns || 0 });
    if (result.error) log.warn("execution error", { error: result.error.substring(0, DISCORD.MAX_LOG_DISPLAY) });

    // 完了リアクション
    await message.reactions.removeAll().catch(() => {});
    await message.react(result.success ? "✅" : "❌");

    if (!result.success && result.error) {
      await thread.send(`❌ **エラー**\n${codeBlock(result.error.substring(0, DISCORD.MAX_ERROR_DISPLAY))}`);
      return;
    }

    // 変更があればコミット確認（gitリポジトリの場合のみ）
    if (git.isGitRepo(project.path)) {
      const files = git.getStatus(project.path);
      if (files.length > 0) {
        const diffStat = git.getDiffStat(project.path);
        const summary =
          result.output.substring(0, DISCORD.MAX_SUMMARY_DISPLAY) || "Claude Code による変更";
        await sendConfirmation(thread, summary, diffStat);
      } else {
        await thread.send("ℹ️ ファイルの変更はありませんでした");
      }
    }
  } catch (e) {
    await streaming.finish();
    await message.reactions.removeAll().catch(() => {});
    await message.react("💥");
    await thread.send(`💥 予期しないエラー: ${e.message}`);
  }
}
