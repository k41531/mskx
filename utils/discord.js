import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  codeBlock,
} from "discord.js";
import { DISCORD, COLORS } from "../config.js";

/**
 * Discordのメッセージ文字数制限に合わせて分割送信
 */
export async function sendLong(channel, text, prefix = "") {
  const MAX = DISCORD.MAX_MESSAGE_LENGTH;
  const fullText = prefix + text;

  if (fullText.length <= MAX) {
    await channel.send(codeBlock(fullText));
    return;
  }

  // 分割して送信
  const chunks = [];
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
export async function sendConfirmation(channel, summary, diffStat) {
  const embed = new EmbedBuilder()
    .setTitle("✅ 実行完了 — コミットしますか？")
    .setDescription(summary.substring(0, DISCORD.MAX_EMBED_DESCRIPTION))
    .addFields({
      name: "変更ファイル",
      value: codeBlock(diffStat.substring(0, DISCORD.MAX_FIELD_VALUE)),
    })
    .setColor(COLORS.SUCCESS)
    .setTimestamp();

  const row = new ActionRowBuilder().addComponents(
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
