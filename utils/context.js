/**
 * Discord スレッド / チャンネルのコンテキスト解決ユーティリティ
 *
 * - contextId: セッション管理用。スレッドならスレッドID、チャンネルならチャンネルID
 * - projectChannelId: プロジェクト解決用。スレッドなら親チャンネルID、チャンネルならそのまま
 */

import { THREAD } from "../config.js";

/**
 * セッション管理用のコンテキストIDを取得
 * スレッド内ならスレッドID、チャンネル直下ならチャンネルID
 *
 * @param {import('discord.js').Message | import('discord.js').ButtonInteraction} messageOrInteraction
 * @returns {string}
 */
export function getContextId(messageOrInteraction) {
  return messageOrInteraction.channel.id;
}

/**
 * プロジェクト解決用のチャンネルIDを取得
 * スレッド内なら親チャンネルID、チャンネル直下ならそのまま
 *
 * @param {import('discord.js').Message | import('discord.js').ButtonInteraction} messageOrInteraction
 * @returns {string}
 */
export function getProjectChannelId(messageOrInteraction) {
  const channel = messageOrInteraction.channel;
  if (channel.isThread()) {
    return channel.parentId;
  }
  return channel.id;
}

/**
 * スレッド名を生成する
 * プロンプトの先頭行から最大 THREAD.NAME_MAX_LENGTH 文字で切り出す
 *
 * @param {string} prompt
 * @returns {string}
 */
export function buildThreadName(prompt) {
  const firstLine = prompt.split("\n")[0].trim();
  if (!firstLine) return "Claude Code";
  if (firstLine.length <= THREAD.NAME_MAX_LENGTH) return firstLine;
  return firstLine.substring(0, THREAD.NAME_MAX_LENGTH - 1) + "…";
}
