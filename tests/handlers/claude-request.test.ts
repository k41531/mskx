import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("discord.js", () => ({
  codeBlock: vi.fn((text) => `\`\`\`\n${text}\n\`\`\``),
}));

vi.mock("../../claude-runner.ts", () => ({
  runClaude: vi.fn(),
  isRunning: vi.fn(),
}));

vi.mock("../../git-manager.ts", () => ({
  isGitRepo: vi.fn(),
  getStatus: vi.fn(),
  getDiffStat: vi.fn(),
}));

vi.mock("../../project-manager.ts", () => ({
  default: {
    get: vi.fn(),
  },
}));

vi.mock("../../utils/discord.ts", () => {
  class MockStreamingDisplay {
    static lastInstance: MockStreamingDisplay | null = null;
    addText = vi.fn();
    addToolUse = vi.fn().mockResolvedValue(undefined);
    finish = vi.fn().mockResolvedValue(undefined);
    constructor() {
      MockStreamingDisplay.lastInstance = this;
    }
  }
  return {
    sendConfirmation: vi.fn(),
    StreamingDisplay: MockStreamingDisplay,
  };
});

vi.mock("../../utils/context.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../utils/context.ts")>();
  return {
    ...actual,
    getProjectChannelId: vi.fn((msg: any) => msg.channel.isThread() ? msg.channel.parentId : msg.channel.id),
    getContextId: vi.fn((msg: any) => msg.channel.id),
  };
});

import { handleClaudeRequest, executeClaudeTask } from "../../handlers/claude-request.ts";
import { runClaude as _runClaude, isRunning as _isRunning } from "../../claude-runner.ts";
import * as _git from "../../git-manager.ts";
import _projectManager from "../../project-manager.ts";
import { sendConfirmation, StreamingDisplay } from "../../utils/discord.ts";

const runClaude = vi.mocked(_runClaude);
const isRunning = vi.mocked(_isRunning);
const git = vi.mocked(_git);
const projectManager = vi.mocked(_projectManager);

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
    await handleClaudeRequest(msg as any);
    expect(msg.reply).toHaveBeenCalledWith(expect.stringContaining("登録"));
  });

  it("creates thread from channel message and calls runClaude", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: true, output: "done" });
    git.isGitRepo.mockReturnValue(false);
    const msg = createMockMessage();
    await handleClaudeRequest(msg as any);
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
    await handleClaudeRequest(msg as any);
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
    await handleClaudeRequest(msg as any);
    expect(msg._thread.send).toHaveBeenCalledWith(expect.stringContaining("実行中"));
  });

  it("creates StreamingDisplay and passes onProgress to runClaude", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: true, output: "result text" });
    git.isGitRepo.mockReturnValue(false);
    const msg = createMockMessage();
    await handleClaudeRequest(msg as any);
    expect(runClaude).toHaveBeenCalledWith("do something", "/app", expect.objectContaining({
      onProgress: expect.any(Function),
    }));
    expect((StreamingDisplay as any).lastInstance).not.toBeNull();
    expect((StreamingDisplay as any).lastInstance.finish).toHaveBeenCalled();
  });

  it("sends confirmation to thread when git changes are new in this task", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: true, output: "created file" });
    git.isGitRepo.mockReturnValue(true);
    // before: no changes, after: changes exist
    git.getStatus
      .mockReturnValueOnce([])
      .mockReturnValueOnce([{ status: "M", file: "file.js" }]);
    git.getDiffStat.mockReturnValue("1 file changed");
    const msg = createMockMessage();
    await handleClaudeRequest(msg as any);
    expect(sendConfirmation).toHaveBeenCalledWith(msg._thread, expect.any(String), "1 file changed");
  });

  it("skips confirmation when no new changes in this task", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: true, output: "no changes" });
    git.isGitRepo.mockReturnValue(true);
    // before and after are the same (pre-existing changes)
    git.getStatus.mockReturnValue([{ status: "M", file: "old.js" }]);
    const msg = createMockMessage();
    await handleClaudeRequest(msg as any);
    expect(sendConfirmation).not.toHaveBeenCalled();
    expect(msg._thread.send).not.toHaveBeenCalledWith(expect.stringContaining("変更はありません"));
  });

  it("skips confirmation when no changes at all", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: true, output: "no changes" });
    git.isGitRepo.mockReturnValue(true);
    git.getStatus.mockReturnValue([]);
    const msg = createMockMessage();
    await handleClaudeRequest(msg as any);
    expect(sendConfirmation).not.toHaveBeenCalled();
  });

  it("sends error to thread", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: false, output: "", error: "something broke" });
    const msg = createMockMessage();
    await handleClaudeRequest(msg as any);
    expect(msg.react).toHaveBeenCalledWith("❌");
    expect(msg._thread.send).toHaveBeenCalledWith(expect.stringContaining("エラー"));
  });

  it("sends crash error to thread", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockRejectedValue(new Error("crash"));
    const msg = createMockMessage();
    await handleClaudeRequest(msg as any);
    expect(msg.react).toHaveBeenCalledWith("💥");
    expect(msg._thread.send).toHaveBeenCalledWith(expect.stringContaining("crash"));
  });

  it("handles thread creation failure gracefully", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    const msg = createMockMessage();
    msg.startThread.mockRejectedValue(new Error("Missing Permissions"));
    await handleClaudeRequest(msg as any);
    expect(msg.reply).toHaveBeenCalledWith(expect.stringContaining("スレッドの作成に失敗"));
    expect(runClaude).not.toHaveBeenCalled();
  });

  it("reactions are on original message, not thread", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    runClaude.mockResolvedValue({ success: true, output: "done" });
    git.isGitRepo.mockReturnValue(false);
    const msg = createMockMessage();
    await handleClaudeRequest(msg as any);
    expect(msg.react).toHaveBeenCalledWith("⏳");
    expect(msg.react).toHaveBeenCalledWith("✅");
    expect(msg.reactions.removeAll).toHaveBeenCalled();
  });
});

describe("executeClaudeTask", () => {
  function createMockChannel(id = "ch-1") {
    return {
      id,
      send: vi.fn().mockResolvedValue({}),
      isThread: () => false,
      parentId: null,
    };
  }

  const project = { name: "app", path: "/app" };

  it("runs claude and sends result to channel", async () => {
    runClaude.mockResolvedValue({ success: true, output: "done" });
    git.isGitRepo.mockReturnValue(false);
    const channel = createMockChannel();
    await executeClaudeTask({
      prompt: "do something",
      project,
      contextId: "ctx-1",
      channel: channel as any,
      messageId: "msg-1",
      channelId: "ch-1",
    });
    expect(runClaude).toHaveBeenCalledWith("do something", "/app", expect.objectContaining({
      contextId: "ctx-1",
      channel,
    }));
    expect((StreamingDisplay as any).lastInstance.finish).toHaveBeenCalled();
  });

  it("updates reactions on originalMessage when provided", async () => {
    runClaude.mockResolvedValue({ success: true, output: "done" });
    git.isGitRepo.mockReturnValue(false);
    const channel = createMockChannel();
    const originalMessage = {
      react: vi.fn().mockResolvedValue({}),
      reactions: { removeAll: vi.fn().mockResolvedValue({}) },
    };
    await executeClaudeTask({
      prompt: "do something",
      project,
      contextId: "ctx-1",
      channel: channel as any,
      originalMessage: originalMessage as any,
      messageId: "msg-1",
      channelId: "ch-1",
    });
    expect(originalMessage.reactions.removeAll).toHaveBeenCalled();
    expect(originalMessage.react).toHaveBeenCalledWith("✅");
  });

  it("skips reactions when originalMessage is not provided", async () => {
    runClaude.mockResolvedValue({ success: false, output: "", error: "fail" });
    const channel = createMockChannel();
    await executeClaudeTask({
      prompt: "do something",
      project,
      contextId: "ctx-1",
      channel: channel as any,
      messageId: "msg-1",
      channelId: "ch-1",
    });
    expect(channel.send).toHaveBeenCalledWith(expect.stringContaining("エラー"));
    // No crash — reactions skipped gracefully
  });

  it("sends git confirmation when new changes exist in this task", async () => {
    runClaude.mockResolvedValue({ success: true, output: "created file" });
    git.isGitRepo.mockReturnValue(true);
    // before: no changes, after: changes exist
    git.getStatus
      .mockReturnValueOnce([])
      .mockReturnValueOnce([{ status: "M", file: "file.js" }]);
    git.getDiffStat.mockReturnValue("1 file changed");
    const channel = createMockChannel();
    await executeClaudeTask({
      prompt: "do something",
      project,
      contextId: "ctx-1",
      channel: channel as any,
      messageId: "msg-1",
      channelId: "ch-1",
    });
    expect(sendConfirmation).toHaveBeenCalledWith(channel, expect.any(String), "1 file changed");
  });

  it("skips confirmation when changes are pre-existing", async () => {
    runClaude.mockResolvedValue({ success: true, output: "just answered" });
    git.isGitRepo.mockReturnValue(true);
    // before and after are the same
    git.getStatus.mockReturnValue([{ status: "M", file: "old.js" }]);
    const channel = createMockChannel();
    await executeClaudeTask({
      prompt: "what is this?",
      project,
      contextId: "ctx-1",
      channel: channel as any,
      messageId: "msg-1",
      channelId: "ch-1",
    });
    expect(sendConfirmation).not.toHaveBeenCalled();
  });

  it("handles crash error and sends message to channel", async () => {
    runClaude.mockRejectedValue(new Error("unexpected crash"));
    const channel = createMockChannel();
    await executeClaudeTask({
      prompt: "do something",
      project,
      contextId: "ctx-1",
      channel: channel as any,
      messageId: "msg-1",
      channelId: "ch-1",
    });
    expect(channel.send).toHaveBeenCalledWith(expect.stringContaining("unexpected crash"));
    expect((StreamingDisplay as any).lastInstance.finish).toHaveBeenCalled();
  });

  it("handles crash error with originalMessage reactions", async () => {
    runClaude.mockRejectedValue(new Error("crash"));
    const channel = createMockChannel();
    const originalMessage = {
      react: vi.fn().mockResolvedValue({}),
      reactions: { removeAll: vi.fn().mockResolvedValue({}) },
    };
    await executeClaudeTask({
      prompt: "do something",
      project,
      contextId: "ctx-1",
      channel: channel as any,
      originalMessage: originalMessage as any,
      messageId: "msg-1",
      channelId: "ch-1",
    });
    expect(originalMessage.react).toHaveBeenCalledWith("💥");
    expect(channel.send).toHaveBeenCalledWith(expect.stringContaining("crash"));
  });
});
