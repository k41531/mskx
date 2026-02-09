import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  codeBlock,
} from "discord.js";
import type { SendableChannels, Message } from "discord.js";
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
 * Claudeの応答をバッファリングし、1つのメッセージを編集して更新する
 */
export class StreamingDisplay {
  private channel: SendableChannels;
  private buffer: string;
  private finished: boolean;
  private flushIntervalMs: number;
  private timer: ReturnType<typeof setInterval>;
  private flushing: Promise<void> | null;
  private currentMessage: Message | null;
  private renderedContent: string;
  private toolLines: string[];

  // codeBlock("") = "```\n\n```" = 8文字分のオーバーヘッド
  private static readonly CODE_BLOCK_OVERHEAD = 8;

  constructor(channel: SendableChannels, flushIntervalMs: number = STREAMING.FLUSH_INTERVAL_MS) {
    this.channel = channel;
    this.buffer = "";
    this.finished = false;
    this.flushing = null;
    this.currentMessage = null;
    this.renderedContent = "";
    this.toolLines = [];
    this.flushIntervalMs = flushIntervalMs;
    this.timer = setInterval(() => {
      if (!this.flushing) {
        this.flushing = this._flush().finally(() => { this.flushing = null; });
      }
    }, this.flushIntervalMs);
  }

  addText(text: string | null | undefined): void {
    if (!text || this.finished) return;
    this.buffer += text;
  }

  async addToolUse(summary: string): Promise<void> {
    if (this.finished) return;
    if (this.flushing) await this.flushing;
    const display = summary.length > DISCORD.MAX_MESSAGE_LENGTH
      ? summary.substring(0, DISCORD.MAX_MESSAGE_LENGTH - 3) + "..."
      : summary;
    this.toolLines.push(display);
    await this._flush();
  }

  private _buildDisplay(text: string, tools: string[]): string {
    let display = text;
    if (tools.length > 0) {
      display += "\n---\n" + tools.join("\n");
    }
    return display;
  }

  private _fitsInMessage(display: string): boolean {
    return (display.length + StreamingDisplay.CODE_BLOCK_OVERHEAD) <= DISCORD.MAX_MESSAGE_LENGTH;
  }

  private async _editOrSend(content: string): Promise<void> {
    if (this.currentMessage) {
      try {
        await this.currentMessage.edit(content);
        return;
      } catch {
        this.currentMessage = null;
      }
    }
    try {
      this.currentMessage = await this.channel.send(content);
    } catch {
      this.currentMessage = null;
    }
  }

  private async _flush(): Promise<void> {
    if (!this.buffer && this.toolLines.length === 0 && !this.renderedContent) return;
    if (!this.buffer && this.renderedContent) {
      // バッファは空だがツール行の更新がある場合
      const display = this._buildDisplay(this.renderedContent, this.toolLines);
      if (this._fitsInMessage(display)) {
        await this._editOrSend(codeBlock(display));
        return;
      }
    }
    if (!this.buffer) return;

    const newText = this.buffer;
    this.buffer = "";

    const candidateRendered = this.renderedContent + newText;
    const candidateDisplay = this._buildDisplay(candidateRendered, this.toolLines);

    if (this._fitsInMessage(candidateDisplay)) {
      this.renderedContent = candidateRendered;
      await this._editOrSend(codeBlock(candidateDisplay));
    } else {
      // 現在のメッセージを確定し、新しいメッセージを開始
      this.currentMessage = null;
      this.renderedContent = newText;
      this.toolLines = [];
      const freshDisplay = this._buildDisplay(this.renderedContent, this.toolLines);
      if (this._fitsInMessage(freshDisplay)) {
        await this._editOrSend(codeBlock(freshDisplay));
      } else {
        // テキスト単体でも超過 → チャンク分割
        await this._sendChunked(newText);
        this.renderedContent = "";
      }
    }
  }

  private async _sendChunked(text: string): Promise<void> {
    const MAX = DISCORD.MAX_MESSAGE_LENGTH - StreamingDisplay.CODE_BLOCK_OVERHEAD;
    let remaining = text;
    while (remaining.length > 0) {
      const chunk = remaining.substring(0, MAX);
      remaining = remaining.substring(MAX);
      try {
        this.currentMessage = await this.channel.send(codeBlock(chunk));
      } catch {
        this.currentMessage = null;
      }
    }
  }

  async finish(): Promise<void> {
    if (this.finished) return;
    this.finished = true;
    clearInterval(this.timer);
    if (this.flushing) await this.flushing;
    await this._flush();
  }
}
