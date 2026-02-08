import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  codeBlock,
} from "discord.js";
import type { SendableChannels } from "discord.js";
import { DISCORD, COLORS, STREAMING } from "../config.ts";

/**
 * Discordのメッセージ文字数制限に合わせて分割送信
 */
export async function sendLong(channel: SendableChannels, text: string, prefix = ""): Promise<void> {
  const MAX = DISCORD.MAX_MESSAGE_LENGTH;
  const fullText = prefix + text;

  if (fullText.length <= MAX) {
    await channel.send(codeBlock(fullText));
    return;
  }

  // 分割して送信
  const chunks: string[] = [];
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
export async function sendConfirmation(channel: SendableChannels, summary: string, diffStat: string): Promise<void> {
  const embed = new EmbedBuilder()
    .setTitle("✅ 実行完了 — コミットしますか？")
    .setDescription(summary.substring(0, DISCORD.MAX_EMBED_DESCRIPTION))
    .addFields({
      name: "変更ファイル",
      value: codeBlock(diffStat.substring(0, DISCORD.MAX_FIELD_VALUE)),
    })
    .setColor(COLORS.SUCCESS)
    .setTimestamp();

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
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

/**
 * ストリーミング表示を管理するクラス
 * Claudeの応答をバッファリングし、定期的にDiscordへ送信する
 */
export class StreamingDisplay {
  private channel: SendableChannels;
  private buffer: string;
  private finished: boolean;
  private flushIntervalMs: number;
  private timer: ReturnType<typeof setInterval>;

  constructor(channel: SendableChannels, flushIntervalMs: number = STREAMING.FLUSH_INTERVAL_MS) {
    this.channel = channel;
    this.buffer = "";
    this.finished = false;
    this.flushIntervalMs = flushIntervalMs;
    this.timer = setInterval(() => this._flush(), this.flushIntervalMs);
  }

  /**
   * テキスト応答をバッファに追加
   */
  addText(text: string | null | undefined): void {
    if (!text || this.finished) return;
    this.buffer += text;
  }

  /**
   * ツール使用を即座に表示
   */
  async addToolUse(summary: string): Promise<void> {
    if (this.finished) return;
    // バッファにテキストが溜まっていたら先にフラッシュ
    await this._flush();
    const display = summary.length > DISCORD.MAX_MESSAGE_LENGTH
      ? summary.substring(0, DISCORD.MAX_MESSAGE_LENGTH - 3) + "..."
      : summary;
    await this.channel.send(display).catch(() => {});
  }

  /**
   * バッファ内のテキストをDiscordに送信
   */
  private async _flush(): Promise<void> {
    if (!this.buffer) return;
    const text = this.buffer;
    this.buffer = "";
    await this._sendChunked(text);
  }

  /**
   * テキストを分割して送信
   */
  private async _sendChunked(text: string): Promise<void> {
    const MAX = DISCORD.MAX_MESSAGE_LENGTH;
    if (text.length <= MAX) {
      await this.channel.send(codeBlock(text)).catch(() => {});
      return;
    }
    let remaining = text;
    while (remaining.length > 0) {
      const chunk = remaining.substring(0, MAX);
      remaining = remaining.substring(MAX);
      await this.channel.send(codeBlock(chunk)).catch(() => {});
    }
  }

  /**
   * ストリーミング完了 — 残りバッファをフラッシュしてタイマー停止
   */
  async finish(): Promise<void> {
    if (this.finished) return;
    this.finished = true;
    clearInterval(this.timer);
    await this._flush();
  }
}
