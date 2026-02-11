import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("discord.js", () => ({
  codeBlock: vi.fn((text) => `\`\`\`\n${text}\n\`\`\``),
}));

vi.mock("../../git.ts", () => ({
  getDiff: vi.fn(),
  getDiffStat: vi.fn(),
  commitAndPush: vi.fn(),
  discardChanges: vi.fn(),
}));

vi.mock("../../agent/mcp-tools.ts", () => ({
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

vi.mock("../../discord/adapter.ts", () => ({
  getProjectChannelId: vi.fn((i: any) => i.channel.isThread() ? i.channel.parentId : i.channel.id),
  getContextId: vi.fn((i: any) => i.channel.id),
}));

import { handleInteraction } from "../../discord/interactions.ts";
import * as _git from "../../git.ts";
import { generateCommitMessage as _generateCommitMessage } from "../../agent/mcp-tools.ts";
import _projectManager from "../../project-manager.ts";
import { isAllowed as _isAllowed } from "../../utils/permissions.ts";

const git = vi.mocked(_git);
const generateCommitMessage = vi.mocked(_generateCommitMessage);
const projectManager = vi.mocked(_projectManager);
const isAllowed = vi.mocked(_isAllowed);

function createMockInteraction(customId: string, userId = "111", channelId = "ch1", { isThread = false, parentId = null as string | null } = {}) {
  return {
    isButton: () => true,
    customId,
    user: { id: userId },
    channel: { id: channelId, isThread: () => isThread, parentId },
    reply: vi.fn().mockResolvedValue({}),
    update: vi.fn().mockResolvedValue({}),
    deferUpdate: vi.fn().mockResolvedValue({}),
    editReply: vi.fn().mockResolvedValue({}),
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

  it("commit_approve: generates commit message from diff and commits", async () => {
    git.getDiffStat.mockReturnValue("1 file changed");
    git.getDiff.mockReturnValue("diff --git a/file.ts b/file.ts\n+login screen");
    generateCommitMessage.mockResolvedValue("feat: ログイン画面を追加");
    git.commitAndPush.mockReturnValue({ success: true, pushed: true, message: "done" });
    const interaction = createMockInteraction("commit_approve");
    await handleInteraction(interaction as any);
    expect(git.getDiff).toHaveBeenCalledWith("/app");
    expect(generateCommitMessage).toHaveBeenCalledWith(
      "diff --git a/file.ts b/file.ts\n+login screen",
      "1 file changed",
    );
    expect(git.commitAndPush).toHaveBeenCalledWith("/app", "feat: ログイン画面を追加");
    expect(interaction.deferUpdate).toHaveBeenCalled();
    expect(interaction.editReply).toHaveBeenCalledWith(
      expect.objectContaining({ embeds: [], components: [] })
    );
  });

  it("commit_approve: shows warning on push failure", async () => {
    git.getDiffStat.mockReturnValue("1 file changed");
    git.getDiff.mockReturnValue("diff content");
    generateCommitMessage.mockResolvedValue("test: テストを追加");
    git.commitAndPush.mockReturnValue({ success: true, pushed: false, message: "push failed" });
    const interaction = createMockInteraction("commit_approve");
    await handleInteraction(interaction as any);
    const editCall = interaction.editReply.mock.calls[0][0];
    expect(editCall.content).toContain("⚠️");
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
