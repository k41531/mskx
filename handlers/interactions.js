import { codeBlock } from "discord.js";
import * as git from "../git-manager.js";
import projectManager from "../project-manager.js";
import { isAllowed } from "../utils/permissions.js";
import { getProjectChannelId, getContextId } from "../utils/context.js";
import { DISCORD } from "../config.js";
import { getLastPrompt, clearLastPrompt } from "./claude-request.js";

export async function handleInteraction(interaction) {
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
      try {
        const diffStat = git.getDiffStat(project.path);
        const prompt = getLastPrompt(getContextId(interaction));
        const commitMsg = prompt
          ? git.generateCommitMessage(prompt, diffStat)
          : `feat: update via Discord Claude Dev\n\n${diffStat.substring(0, DISCORD.MAX_COMMIT_DIFF_DISPLAY)}`;
        clearLastPrompt(getContextId(interaction));
        const result = git.commitAndPush(project.path, commitMsg);
        const icon = result.success ? (result.pushed === false ? "⚠️" : "✅") : "⚠️";
        await interaction.update({
          content: result.success
            ? `${icon} **コミット完了**\n${codeBlock(result.message)}`
            : `⚠️ ${result.message}`,
          embeds: [],
          components: [],
        });
      } catch (e) {
        await interaction.update({
          content: `❌ コミット失敗: ${e.message}`,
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
          content: `❌ 破棄失敗: ${e.message}`,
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
