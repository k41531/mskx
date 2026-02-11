import { codeBlock } from "discord.js";
import type { Interaction } from "discord.js";
import * as git from "../git.ts";
import { generateCommitMessage } from "../agent/mcp-tools.ts";
import projectManager from "../project-manager.ts";
import { isAllowed } from "../utils/permissions.ts";
import { getProjectChannelId } from "./adapter.ts";
import { COMMIT } from "../config.ts";

export async function handleInteraction(interaction: Interaction): Promise<void> {
  if (!interaction.isButton()) return;
  if (!isAllowed(interaction.user.id)) {
    await interaction.reply({
      content: "権限がありません",
      ephemeral: true,
    });
    return;
  }

  const project = projectManager.get(getProjectChannelId(interaction));
  if (!project) {
    await interaction.reply({
      content: "プロジェクトが見つかりません",
      ephemeral: true,
    });
    return;
  }

  switch (interaction.customId) {
    case "commit_approve": {
      // Haiku 呼び出しに時間がかかるため、先に deferUpdate で応答（3秒制限回避）
      await interaction.deferUpdate();
      try {
        const diffStat = git.getDiffStat(project.path);
        const diff = git.getDiff(project.path);
        const commitMsg = await generateCommitMessage(
          diff.length > COMMIT.MAX_DIFF_LENGTH ? diff.substring(0, COMMIT.MAX_DIFF_LENGTH) : diff,
          diffStat,
        );
        const result = git.commitAndPush(project.path, commitMsg);
        const icon = result.success ? (result.pushed === false ? "⚠️" : "✅") : "⚠️";
        await interaction.editReply({
          content: result.success
            ? `${icon} **コミット完了**\n${codeBlock(result.message)}`
            : `⚠️ ${result.message}`,
          embeds: [],
          components: [],
        });
      } catch (e) {
        await interaction.editReply({
          content: `❌ コミット失敗: ${(e as Error).message}`,
          embeds: [],
          components: [],
        });
      }
      break;
    }

    case "commit_reject": {
      try {
        git.discardChanges(project.path);
        await interaction.update({
          content: "🗑️ 変更を破棄しました",
          embeds: [],
          components: [],
        });
      } catch (e) {
        await interaction.update({
          content: `❌ 破棄失敗: ${(e as Error).message}`,
          embeds: [],
          components: [],
        });
      }
      break;
    }

    case "commit_hold": {
      await interaction.update({
        content: "🔄 変更を保留中 — 次の指示を送るか、`!commit` / `!discard` で操作できます",
        embeds: [],
        components: [],
      });
      break;
    }
  }
}
