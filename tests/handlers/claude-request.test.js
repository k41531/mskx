import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("discord.js", () => ({
  codeBlock: vi.fn((text) => `\`\`\`\n${text}\n\`\`\``),
}));

vi.mock("../../claude-runner.js", () => ({
  runClaude: vi.fn(),
  isRunning: vi.fn(),
}));

vi.mock("../../git-manager.js", () => ({
  isGitRepo: vi.fn(),
  getStatus: vi.fn(),
  getDiffStat: vi.fn(),
}));

vi.mock("../../project-manager.js", () => ({
  default: {
    get: vi.fn(),
  },
}));

vi.mock("../../utils/discord.js", () => ({
  sendLong: vi.fn(),
  sendConfirmation: vi.fn(),
}));

import { handleClaudeRequest, getLastPrompt, clearLastPrompt } from "../../handlers/claude-request.js";
import { runClaude, isRunning } from "../../claude-runner.js";
import * as git from "../../git-manager.js";
import projectManager from "../../project-manager.js";
import { sendLong, sendConfirmation } from "../../utils/discord.js";

function createMockMessage(content = "do something", channelId = "ch1") {
  return {
    content,
    author: { bot: false, id: "111", tag: "user#0001" },
    channel: { id: channelId, send: vi.fn().mockResolvedValue({}) },
    reply: vi.fn().mockResolvedValue({}),
    react: vi.fn().mockResolvedValue({}),
    reactions: { removeAll: vi.fn().mockResolvedValue({}) },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  isRunning.mockReturnValue(false);
});

describe("handleClaudeRequest", () => {
  it("replies with registration prompt when no project", async () => {
    projectManager.get.mockReturnValue(null);
    const msg = createMockMessage();
    await handleClaudeRequest(msg);
    expect(msg.reply).toHaveBeenCalledWith(expect.stringContaining("登録"));
  });

  it("replies with busy message when already running", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    isRunning.mockReturnValue(true);
    const msg = createMockMessage();
    await handleClaudeRequest(msg);
    expect(msg.reply).toHaveBeenCalledWith(expect.stringContaining("実行中"));
  });

  it("adds hourglass reaction and calls runClaude", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: true, output: "done" });
    git.isGitRepo.mockReturnValue(false);
    const msg = createMockMessage();
    await handleClaudeRequest(msg);
    expect(msg.react).toHaveBeenCalledWith("⏳");
    expect(runClaude).toHaveBeenCalled();
  });

  it("sends confirmation when git changes exist", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: true, output: "created file" });
    git.isGitRepo.mockReturnValue(true);
    git.getStatus.mockReturnValue([{ status: "M", file: "file.js" }]);
    git.getDiffStat.mockReturnValue("1 file changed");
    const msg = createMockMessage();
    await handleClaudeRequest(msg);
    expect(sendConfirmation).toHaveBeenCalled();
  });

  it("sends no changes message when git is clean", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: true, output: "no changes" });
    git.isGitRepo.mockReturnValue(true);
    git.getStatus.mockReturnValue([]);
    const msg = createMockMessage();
    await handleClaudeRequest(msg);
    expect(msg.channel.send).toHaveBeenCalledWith(expect.stringContaining("変更はありません"));
  });

  it("handles errors with error emoji", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: false, output: "", error: "something broke" });
    const msg = createMockMessage();
    await handleClaudeRequest(msg);
    expect(msg.react).toHaveBeenCalledWith("❌");
    expect(msg.reply).toHaveBeenCalledWith(expect.stringContaining("エラー"));
  });

  it("stores the user prompt for commit message generation", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: true, output: "done" });
    git.isGitRepo.mockReturnValue(true);
    git.getStatus.mockReturnValue([{ status: "M", file: "file.js" }]);
    git.getDiffStat.mockReturnValue("1 file changed");
    const msg = createMockMessage("ログイン機能を追加して", "ch-test");
    await handleClaudeRequest(msg);
    expect(getLastPrompt("ch-test")).toBe("ログイン機能を追加して");
  });

  it("clearLastPrompt removes stored prompt", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: true, output: "done" });
    git.isGitRepo.mockReturnValue(false);
    const msg = createMockMessage("テスト用プロンプト", "ch-clear");
    await handleClaudeRequest(msg);
    expect(getLastPrompt("ch-clear")).toBe("テスト用プロンプト");
    clearLastPrompt("ch-clear");
    expect(getLastPrompt("ch-clear")).toBeNull();
  });
});
