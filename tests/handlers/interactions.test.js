import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("discord.js", () => ({
  codeBlock: vi.fn((text) => `\`\`\`\n${text}\n\`\`\``),
}));

vi.mock("../../git-manager.js", () => ({
  getDiffStat: vi.fn(),
  commitAndPush: vi.fn(),
  discardChanges: vi.fn(),
  generateCommitMessage: vi.fn(),
}));

vi.mock("../../project-manager.js", () => ({
  default: {
    get: vi.fn(),
  },
}));

vi.mock("../../utils/permissions.js", () => ({
  isAllowed: vi.fn(),
}));

vi.mock("../../handlers/claude-request.js", () => ({
  getLastPrompt: vi.fn(),
  clearLastPrompt: vi.fn(),
}));

vi.mock("../../utils/context.js", () => ({
  getProjectChannelId: vi.fn((i) => i.channel.isThread() ? i.channel.parentId : i.channel.id),
  getContextId: vi.fn((i) => i.channel.id),
}));

import { handleInteraction } from "../../handlers/interactions.js";
import * as git from "../../git-manager.js";
import projectManager from "../../project-manager.js";
import { isAllowed } from "../../utils/permissions.js";
import { getLastPrompt, clearLastPrompt } from "../../handlers/claude-request.js";

function createMockInteraction(customId, userId = "111", channelId = "ch1", { isThread = false, parentId = null } = {}) {
  return {
    isButton: () => true,
    customId,
    user: { id: userId },
    channel: { id: channelId, isThread: () => isThread, parentId },
    reply: vi.fn().mockResolvedValue({}),
    update: vi.fn().mockResolvedValue({}),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  isAllowed.mockReturnValue(true);
  projectManager.get.mockReturnValue({ name: "app", path: "/app" });
});

describe("handleInteraction", () => {
  it("ignores non-button interactions", async () => {
    const interaction = { isButton: () => false };
    await handleInteraction(interaction);
    // No error thrown
  });

  it("rejects unauthorized users with ephemeral reply", async () => {
    isAllowed.mockReturnValue(false);
    const interaction = createMockInteraction("commit_approve");
    await handleInteraction(interaction);
    expect(interaction.reply).toHaveBeenCalledWith(
      expect.objectContaining({ ephemeral: true })
    );
  });

  it("commit_approve: generates commit message from prompt and commits", async () => {
    getLastPrompt.mockReturnValue("ログイン画面を追加して");
    git.getDiffStat.mockReturnValue("1 file changed");
    git.generateCommitMessage.mockReturnValue("feat: ログイン画面を追加して\n\n1 file changed");
    git.commitAndPush.mockReturnValue({ success: true, pushed: true, message: "done" });
    const interaction = createMockInteraction("commit_approve");
    await handleInteraction(interaction);
    expect(git.generateCommitMessage).toHaveBeenCalledWith("ログイン画面を追加して", "1 file changed");
    expect(git.commitAndPush).toHaveBeenCalledWith("/app", "feat: ログイン画面を追加して\n\n1 file changed");
    expect(clearLastPrompt).toHaveBeenCalledWith("ch1");
    expect(interaction.update).toHaveBeenCalledWith(
      expect.objectContaining({ embeds: [], components: [] })
    );
  });

  it("commit_approve: falls back to default message when no prompt", async () => {
    getLastPrompt.mockReturnValue(null);
    git.getDiffStat.mockReturnValue("1 file changed");
    git.commitAndPush.mockReturnValue({ success: true, pushed: true, message: "done" });
    const interaction = createMockInteraction("commit_approve");
    await handleInteraction(interaction);
    expect(git.generateCommitMessage).not.toHaveBeenCalled();
    expect(git.commitAndPush).toHaveBeenCalledWith(
      "/app",
      expect.stringContaining("feat: update via Discord Claude Dev")
    );
  });

  it("commit_approve: shows warning on push failure", async () => {
    getLastPrompt.mockReturnValue("テストを追加");
    git.getDiffStat.mockReturnValue("1 file changed");
    git.generateCommitMessage.mockReturnValue("test: テストを追加\n\n1 file changed");
    git.commitAndPush.mockReturnValue({ success: true, pushed: false, message: "push failed" });
    const interaction = createMockInteraction("commit_approve");
    await handleInteraction(interaction);
    const updateCall = interaction.update.mock.calls[0][0];
    expect(updateCall.content).toContain("⚠️");
  });

  it("commit_reject: discards and updates message", async () => {
    git.discardChanges.mockReturnValue("discarded");
    const interaction = createMockInteraction("commit_reject");
    await handleInteraction(interaction);
    expect(git.discardChanges).toHaveBeenCalledWith("/app");
    expect(interaction.update).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining("破棄") })
    );
  });

  it("commit_hold: updates with hold message", async () => {
    const interaction = createMockInteraction("commit_hold");
    await handleInteraction(interaction);
    expect(interaction.update).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining("保留") })
    );
  });
});
