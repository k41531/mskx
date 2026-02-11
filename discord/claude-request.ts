import { codeBlock } from "discord.js";
import type { Message, SendableChannels } from "discord.js";
import { runTask, isRunning } from "../agent/runner.ts";
import * as git from "../git.ts";
import projectManager from "../project-manager.ts";
import { sendConfirmation, StreamingDisplay } from "./display.ts";
import { createQuestionChannel } from "./question-bridge.ts";
import { getProjectChannelId, buildThreadName } from "./adapter.ts";
import { CLAUDE, DISCORD, THREAD } from "../config.ts";
import type { Project, FileStatus } from "../types.ts";
import createLogger from "../utils/logger.ts";

const log = createLogger("claude-request");

// ============================================================
// 共通実行ロジック
// ============================================================

export interface ExecuteClaudeTaskParams {
  prompt: string;
  project: Project;
  contextId: string;
  channel: SendableChannels;
  /** リアクション更新用の元メッセージ（なければリアクション操作をスキップ） */
  originalMessage?: Message;
  messageId: string;
  channelId: string;
}

/**
 * Claude Code タスクの実行共通処理
 * 通常リクエストとクラッシュ復旧の両方から呼ばれる
 */
export async function executeClaudeTask(params: ExecuteClaudeTaskParams): Promise<void> {
  const { prompt, project, contextId, channel, originalMessage, messageId, channelId } = params;

  const streaming = new StreamingDisplay(channel);

  // タスク実行前のgit statusスナップショット（コミット確認の判定用）
  const statusBefore = git.isGitRepo(project.path) ? git.getStatus(project.path) : [];

  try {
    log.info("execution started", { project: project.name, path: project.path, contextId });
    const result = await runTask({
      prompt,
      cwd: project.path,
      timeout: CLAUDE.TIMEOUT_MS,
      contextId,
      questionChannel: createQuestionChannel(channel as SendableChannels & { id: string }),
      messageId,
      channelId,
      onProgress: async (event) => {
        if (event.type === "assistant") {
          streaming.addText(event.text);
        } else if (event.type === "tool") {
          await streaming.addToolUse(event.summary!);
        }
      },
    });

    await streaming.finish();

    log.info("execution completed", { success: result.success, outputLength: result.output?.length || 0, costUsd: result.costUsd || 0, numTurns: result.numTurns || 0 });
    if (result.error) log.warn("execution error", { error: result.error.substring(0, DISCORD.MAX_LOG_DISPLAY) });

    // 完了リアクション
    if (originalMessage) {
      await originalMessage.reactions.removeAll().catch(() => {});
      await originalMessage.react(result.success ? "✅" : "❌");
    }

    if (!result.success && result.error) {
      await channel.send(`❌ **エラー**\n${codeBlock(result.error.substring(0, DISCORD.MAX_ERROR_DISPLAY))}`);
      return;
    }

    // このタスクで新たに変更が発生した場合のみコミット確認
    if (git.isGitRepo(project.path)) {
      const filesAfter = git.getStatus(project.path);
      const hasNewChanges = filesAfter.length > 0 && !isSameStatus(statusBefore, filesAfter);
      if (hasNewChanges) {
        const diffStat = git.getDiffStat(project.path);
        const summary =
          result.output.substring(0, DISCORD.MAX_SUMMARY_DISPLAY) || "Claude Code による変更";
        await sendConfirmation(channel, summary, diffStat);
      }
    }
  } catch (e) {
    await streaming.finish();
    if (originalMessage) {
      await originalMessage.reactions.removeAll().catch(() => {});
      await originalMessage.react("💥");
    }
    await channel.send(`💥 予期しないエラー: ${(e as Error).message}`);
  }
}

// ============================================================
// Discord メッセージからの Claude リクエスト
// ============================================================

/**
 * スレッドを解決する（チャンネルなら新規作成、スレッドならそのまま返す）
 */
async function resolveThread(message: Message) {
  if (message.channel.isThread()) {
    return message.channel;
  }
  return message.startThread({
    name: buildThreadName(message.content),
    autoArchiveDuration: THREAD.AUTO_ARCHIVE_DURATION,
  });
}

/**
 * 2つのFileStatus配列が同一かどうかを判定
 */
function isSameStatus(a: FileStatus[], b: FileStatus[]): boolean {
  if (a.length !== b.length) return false;
  const serialize = (files: FileStatus[]) =>
    files.map((f) => `${f.status}:${f.file}`).sort().join("\n");
  return serialize(a) === serialize(b);
}

export async function handleClaudeRequest(message: Message): Promise<void> {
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
    log.error("failed to create thread", { error: (e as Error).message });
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

  await executeClaudeTask({
    prompt: message.content,
    project,
    contextId,
    channel: thread,
    originalMessage: message,
    messageId: message.id,
    channelId: thread.id,
  });
}
