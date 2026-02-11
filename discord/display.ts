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
 * テキスト応答は生Markdownで、ツール使用はコードブロックで別メッセージとして送信する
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
  private mode: "text" | "tool";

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
    this.mode = "text";
    this.flushIntervalMs = flushIntervalMs;
    this.timer = setInterval(() => {
      if (!this.flushing) {
        this.flushing = this._flush().finally(() => { this.flushing = null; });
      }
    }, this.flushIntervalMs);
  }

  addText(text: string | null | undefined): void {
    if (!text || this.finished) return;
    if (this.mode === "tool") {
      // ツールメッセージを確定し、新しいテキストメッセージを開始
      this.currentMessage = null;
      this.renderedContent = "";
      this.toolLines = [];
      this.mode = "text";
    }
    this.buffer += text;
  }

  async addToolUse(summary: string): Promise<void> {
    if (this.finished) return;
    if (this.flushing) await this.flushing;

    // テキストモードならテキストメッセージを確定してからツールモードへ
    if (this.mode === "text") {
      await this._flushText();
      this.currentMessage = null;
      this.renderedContent = "";
      this.mode = "tool";
      this.toolLines = [];
    }

    const display = summary.length > DISCORD.MAX_MESSAGE_LENGTH
      ? summary.substring(0, DISCORD.MAX_MESSAGE_LENGTH - 3) + "..."
      : summary;
    this.toolLines.push(display);
    await this._flushTool();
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
    if (this.mode === "text") {
      await this._flushText();
    } else {
      await this._flushTool();
    }
  }

  private async _flushText(): Promise<void> {
    if (!this.buffer && !this.renderedContent) return;
    if (!this.buffer) return;

    const newText = this.buffer;
    this.buffer = "";

    const candidateRendered = this.renderedContent + newText;

    if (candidateRendered.length <= DISCORD.MAX_MESSAGE_LENGTH) {
      this.renderedContent = candidateRendered;
      await this._editOrSend(this.renderedContent);
    } else {
      // 現在のメッセージを確定し、新しいメッセージを開始
      this.currentMessage = null;
      this.renderedContent = newText;

      if (newText.length <= DISCORD.MAX_MESSAGE_LENGTH) {
        await this._editOrSend(this.renderedContent);
      } else {
        // テキスト単体でも超過 → チャンク分割（生テキスト）
        await this._sendChunkedRaw(newText);
        this.renderedContent = "";
      }
    }
  }

  private async _flushTool(): Promise<void> {
    if (this.toolLines.length === 0) return;
    const content = this.toolLines.join("\n");
    const wrapped = codeBlock(content);

    if (wrapped.length <= DISCORD.MAX_MESSAGE_LENGTH) {
      await this._editOrSend(wrapped);
    } else {
      this.currentMessage = null;
      await this._sendChunkedCodeBlock(content);
    }
  }

  private async _sendChunkedRaw(text: string): Promise<void> {
    const MAX = DISCORD.MAX_MESSAGE_LENGTH;
    let remaining = text;
    while (remaining.length > 0) {
      const chunk = remaining.substring(0, MAX);
      remaining = remaining.substring(MAX);
      try {
        this.currentMessage = await this.channel.send(chunk);
      } catch {
        this.currentMessage = null;
      }
    }
  }

  private async _sendChunkedCodeBlock(text: string): Promise<void> {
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
