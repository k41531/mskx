import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("discord.js", () => ({
  codeBlock: vi.fn((text) => `\`\`\`\n${text}\n\`\`\``),
}));

vi.mock("../../git-manager.ts", () => ({
  getDiffStat: vi.fn(),
  commitAndPush: vi.fn(),
  discardChanges: vi.fn(),
  generateCommitMessage: vi.fn(),
}));

vi.mock("../../project-manager.ts", () => ({
  default: {
    get: vi.fn(),
  },
}));

vi.mock("../../utils/permissions.ts", () => ({
  isAllowed: vi.fn(),
}));

vi.mock("../../handlers/claude-request.ts", () => ({
  getLastPrompt: vi.fn(),
  clearLastPrompt: vi.fn(),
}));

vi.mock("../../utils/context.ts", () => ({
  getProjectChannelId: vi.fn((i: any) => i.channel.isThread() ? i.channel.parentId : i.channel.id),
  getContextId: vi.fn((i: any) => i.channel.id),
}));

import { handleInteraction } from "../../handlers/interactions.ts";
import * as _git from "../../git-manager.ts";
import _projectManager from "../../project-manager.ts";
import { isAllowed as _isAllowed } from "../../utils/permissions.ts";
import { getLastPrompt as _getLastPrompt, clearLastPrompt } from "../../handlers/claude-request.ts";

const git = vi.mocked(_git);
const projectManager = vi.mocked(_projectManager);
const isAllowed = vi.mocked(_isAllowed);
const getLastPrompt = vi.mocked(_getLastPrompt);

function createMockInteraction(customId: string, userId = "111", channelId = "ch1", { isThread = false, parentId = null as string | null } = {}) {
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
    await handleInteraction(interaction as any);
    // No error thrown
  });

  it("rejects unauthorized users with ephemeral reply", async () => {
    isAllowed.mockReturnValue(false);
    const interaction = createMockInteraction("commit_approve");
    await handleInteraction(interaction as any);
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
    await handleInteraction(interaction as any);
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
    await handleInteraction(interaction as any);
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
    await handleInteraction(interaction as any);
    const updateCall = interaction.update.mock.calls[0][0];
    expect(updateCall.content).toContain("⚠️");
  });

  it("commit_reject: discards and updates message", async () => {
    git.discardChanges.mockReturnValue("discarded");
    const interaction = createMockInteraction("commit_reject");
    await handleInteraction(interaction as any);
    expect(git.discardChanges).toHaveBeenCalledWith("/app");
    expect(interaction.update).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining("破棄") })
    );
  });

  it("commit_hold: updates with hold message", async () => {
    const interaction = createMockInteraction("commit_hold");
    await handleInteraction(interaction as any);
    expect(interaction.update).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining("保留") })
    );
  });
});
