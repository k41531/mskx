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

vi.mock("../../utils/discord.js", () => {
  class MockStreamingDisplay {
    constructor() {
      MockStreamingDisplay.lastInstance = this;
      this.addText = vi.fn();
      this.addToolUse = vi.fn().mockResolvedValue(undefined);
      this.finish = vi.fn().mockResolvedValue(undefined);
    }
  }
  MockStreamingDisplay.lastInstance = null;
  return {
    sendConfirmation: vi.fn(),
    StreamingDisplay: MockStreamingDisplay,
  };
});

vi.mock("../../utils/context.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getProjectChannelId: vi.fn((msg) => msg.channel.isThread() ? msg.channel.parentId : msg.channel.id),
    getContextId: vi.fn((msg) => msg.channel.id),
  };
});

import { handleClaudeRequest, getLastPrompt, clearLastPrompt } from "../../handlers/claude-request.js";
import { runClaude, isRunning } from "../../claude-runner.js";
import * as git from "../../git-manager.js";
import projectManager from "../../project-manager.js";
import { sendConfirmation, StreamingDisplay } from "../../utils/discord.js";

function createMockThread(threadId = "thread-1") {
  return {
    id: threadId,
    send: vi.fn().mockResolvedValue({}),
    isThread: () => true,
    parentId: null,
  };
}

function createMockMessage(content = "do something", channelId = "ch1", { isThread = false, parentId = null } = {}) {
  const thread = createMockThread("thread-" + channelId);
  return {
    content,
    author: { bot: false, id: "111", tag: "user#0001" },
    channel: { id: channelId, isThread: () => isThread, parentId, send: vi.fn().mockResolvedValue({}) },
    reply: vi.fn().mockResolvedValue({}),
    react: vi.fn().mockResolvedValue({}),
    reactions: { removeAll: vi.fn().mockResolvedValue({}) },
    startThread: vi.fn().mockResolvedValue(thread),
    _thread: thread,
  };
}

function createMockThreadMessage(content = "do something", threadId = "thread-1", parentChannelId = "ch1") {
  return {
    content,
    author: { bot: false, id: "111", tag: "user#0001" },
    channel: { id: threadId, isThread: () => true, parentId: parentChannelId, send: vi.fn().mockResolvedValue({}) },
    reply: vi.fn().mockResolvedValue({}),
    react: vi.fn().mockResolvedValue({}),
    reactions: { removeAll: vi.fn().mockResolvedValue({}) },
    startThread: vi.fn(),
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

  it("creates thread from channel message and calls runClaude", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: true, output: "done" });
    git.isGitRepo.mockReturnValue(false);
    const msg = createMockMessage();
    await handleClaudeRequest(msg);
    expect(msg.startThread).toHaveBeenCalledWith(
      expect.objectContaining({ name: expect.any(String) })
    );
    expect(msg.react).toHaveBeenCalledWith("⏳");
    expect(runClaude).toHaveBeenCalledWith("do something", "/app", expect.objectContaining({
      contextId: msg._thread.id,
      channel: msg._thread,
    }));
  });

  it("does not create thread when already in a thread", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: true, output: "done" });
    git.isGitRepo.mockReturnValue(false);
    const msg = createMockThreadMessage("do something", "thread-1", "ch1");
    await handleClaudeRequest(msg);
    expect(msg.startThread).not.toHaveBeenCalled();
    expect(runClaude).toHaveBeenCalledWith("do something", "/app", expect.objectContaining({
      contextId: "thread-1",
      channel: msg.channel,
    }));
  });

  it("replies with busy message when already running", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    isRunning.mockReturnValue(true);
    const msg = createMockMessage();
    await handleClaudeRequest(msg);
    expect(msg._thread.send).toHaveBeenCalledWith(expect.stringContaining("実行中"));
  });

  it("creates StreamingDisplay and passes onProgress to runClaude", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: true, output: "result text" });
    git.isGitRepo.mockReturnValue(false);
    const msg = createMockMessage();
    await handleClaudeRequest(msg);
    expect(runClaude).toHaveBeenCalledWith("do something", "/app", expect.objectContaining({
      onProgress: expect.any(Function),
    }));
    expect(StreamingDisplay.lastInstance).not.toBeNull();
    expect(StreamingDisplay.lastInstance.finish).toHaveBeenCalled();
  });

  it("sends confirmation to thread when git changes exist", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: true, output: "created file" });
    git.isGitRepo.mockReturnValue(true);
    git.getStatus.mockReturnValue([{ status: "M", file: "file.js" }]);
    git.getDiffStat.mockReturnValue("1 file changed");
    const msg = createMockMessage();
    await handleClaudeRequest(msg);
    expect(sendConfirmation).toHaveBeenCalledWith(msg._thread, expect.any(String), "1 file changed");
  });

  it("sends no changes message to thread", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: true, output: "no changes" });
    git.isGitRepo.mockReturnValue(true);
    git.getStatus.mockReturnValue([]);
    const msg = createMockMessage();
    await handleClaudeRequest(msg);
    expect(msg._thread.send).toHaveBeenCalledWith(expect.stringContaining("変更はありません"));
  });

  it("sends error to thread", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: false, output: "", error: "something broke" });
    const msg = createMockMessage();
    await handleClaudeRequest(msg);
    expect(msg.react).toHaveBeenCalledWith("❌");
    expect(msg._thread.send).toHaveBeenCalledWith(expect.stringContaining("エラー"));
  });

  it("sends crash error to thread", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockRejectedValue(new Error("crash"));
    const msg = createMockMessage();
    await handleClaudeRequest(msg);
    expect(msg.react).toHaveBeenCalledWith("💥");
    expect(msg._thread.send).toHaveBeenCalledWith(expect.stringContaining("crash"));
  });

  it("stores the user prompt keyed by thread ID", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: true, output: "done" });
    git.isGitRepo.mockReturnValue(true);
    git.getStatus.mockReturnValue([{ status: "M", file: "file.js" }]);
    git.getDiffStat.mockReturnValue("1 file changed");
    const msg = createMockMessage("ログイン機能を追加して", "ch-test");
    await handleClaudeRequest(msg);
    expect(getLastPrompt(msg._thread.id)).toBe("ログイン機能を追加して");
  });

  it("clearLastPrompt removes stored prompt", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: true, output: "done" });
    git.isGitRepo.mockReturnValue(false);
    const msg = createMockMessage("テスト用プロンプト", "ch-clear");
    await handleClaudeRequest(msg);
    const threadId = msg._thread.id;
    expect(getLastPrompt(threadId)).toBe("テスト用プロンプト");
    clearLastPrompt(threadId);
    expect(getLastPrompt(threadId)).toBeNull();
  });

  it("handles thread creation failure gracefully", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    const msg = createMockMessage();
    msg.startThread.mockRejectedValue(new Error("Missing Permissions"));
    await handleClaudeRequest(msg);
    expect(msg.reply).toHaveBeenCalledWith(expect.stringContaining("スレッドの作成に失敗"));
    expect(runClaude).not.toHaveBeenCalled();
  });

  it("reactions are on original message, not thread", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: true, output: "done" });
    git.isGitRepo.mockReturnValue(false);
    const msg = createMockMessage();
    await handleClaudeRequest(msg);
    expect(msg.react).toHaveBeenCalledWith("⏳");
    expect(msg.react).toHaveBeenCalledWith("✅");
    expect(msg.reactions.removeAll).toHaveBeenCalled();
  });
});
