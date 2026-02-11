import { EmbedBuilder } from "discord.js";
import type { SendableChannels } from "discord.js";
import { QUESTION, COLORS } from "../config.ts";
import createLogger from "../utils/logger.ts";
import type { PendingQuestion, QuestionChannel } from "../types.ts";

const log = createLogger("question-bridge");

// channelId → { resolve, reject, timeoutId }
const pendingQuestions = new Map<string, PendingQuestion>();

/**
 * Discord チャンネルに質問を送信し、ユーザーの返信を待つ
 */
export function askQuestion(channel: SendableChannels & { id: string }, question: string): Promise<string> {
  const channelId = channel.id;

  if (pendingQuestions.has(channelId)) {
    return Promise.reject(new Error("このチャンネルには未回答の質問があります"));
  }

  return new Promise((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      pendingQuestions.delete(channelId);
      log.warn("question timed out", { channelId, question: question.substring(0, 80) });
      resolve("（回答なし — タイムアウト）");
    }, QUESTION.TIMEOUT_MS);

    pendingQuestions.set(channelId, { resolve, reject, timeoutId });

    const embed = new EmbedBuilder()
      .setTitle("Claude からの質問")
      .setDescription(question)
      .setColor(COLORS.QUESTION)
      .setFooter({ text: `${QUESTION.TIMEOUT_MS / 60000}分以内に返信してください` })
      .setTimestamp();

    channel.send({ embeds: [embed] }).catch((err: Error) => {
      clearTimeout(timeoutId);
      pendingQuestions.delete(channelId);
      log.error("failed to send question", { channelId, error: err.message });
      reject(new Error(`質問の送信に失敗: ${err.message}`));
    });

    log.info("question sent", { channelId, question: question.substring(0, 80) });
  });
}

/**
 * ユーザーの返信を受け取り、待機中の質問を解決する
 */
export function handleReply(channelId: string, content: string): boolean {
  const pending = pendingQuestions.get(channelId);
  if (!pending) return false;

  clearTimeout(pending.timeoutId);
  pendingQuestions.delete(channelId);
  log.info("question answered", { channelId, answer: content.substring(0, 80) });
  pending.resolve(content);
  return true;
}

/**
 * 未回答の質問があるか
 */
export function hasPendingQuestion(channelId: string): boolean {
  return pendingQuestions.has(channelId);
}

/**
 * 特定チャンネルの未回答質問をキャンセル
 */
export function cancelPendingQuestion(channelId: string): void {
  const pending = pendingQuestions.get(channelId);
  if (pending) {
    clearTimeout(pending.timeoutId);
    pendingQuestions.delete(channelId);
    pending.resolve("（質問がキャンセルされました）");
    log.info("cancelled pending question", { channelId });
  }
}

/**
 * 全チャンネルの未回答質問をキャンセル（シャットダウン用）
 */
export function cancelAllPendingQuestions(): void {
  for (const [channelId, pending] of pendingQuestions) {
    clearTimeout(pending.timeoutId);
    pending.resolve("（質問がキャンセルされました）");
    log.info("cancelled pending question", { channelId });
  }
  pendingQuestions.clear();
}

/**
 * Discord チャンネルから QuestionChannel ドメインインターフェースを作成
 * agent レイヤーは discord.js を知らずにこのインターフェースを使用する
 */
export function createQuestionChannel(channel: SendableChannels & { id: string }): QuestionChannel {
  return {
    id: channel.id,
    askQuestion: (question: string) => askQuestion(channel, question),
    cancel: () => cancelPendingQuestion(channel.id),
  };
}
