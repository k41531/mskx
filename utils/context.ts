/**
 * Discord スレッド / チャンネルのコンテキスト解決ユーティリティ
 *
 * - contextId: セッション管理用。スレッドならスレッドID、チャンネルならチャンネルID
 * - projectChannelId: プロジェクト解決用。スレッドなら親チャンネルID、チャンネルならそのまま
 */

import type { Message, ButtonInteraction } from "discord.js";
import { THREAD } from "../config.ts";

type MessageOrInteraction = Message | ButtonInteraction;

/**
 * セッション管理用のコンテキストIDを取得
 * スレッド内ならスレッドID、チャンネル直下ならチャンネルID
 */
export function getContextId(messageOrInteraction: MessageOrInteraction): string {
  return messageOrInteraction.channel!.id;
}

/**
 * プロジェクト解決用のチャンネルIDを取得
 * スレッド内なら親チャンネルID、チャンネル直下ならそのまま
 */
export function getProjectChannelId(messageOrInteraction: MessageOrInteraction): string {
  const channel = messageOrInteraction.channel!;
  if (channel.isThread()) {
    return channel.parentId!;
  }
  return channel.id;
}

/**
 * スレッド名を生成する
 * プロンプトの先頭行から最大 THREAD.NAME_MAX_LENGTH 文字で切り出す
 */
export function buildThreadName(prompt: string): string {
  const firstLine = prompt.split("\n")[0].trim();
  if (!firstLine) return "Claude Code";
  if (firstLine.length <= THREAD.NAME_MAX_LENGTH) return firstLine;
  return firstLine.substring(0, THREAD.NAME_MAX_LENGTH - 1) + "…";
}
