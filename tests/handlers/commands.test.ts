import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("discord.js", () => {
  class EmbedBuilder {
    setTitle() { return this; }
    setDescription() { return this; }
    addFields() { return this; }
    setColor() { return this; }
    setTimestamp() { return this; }
  }
  return {
    EmbedBuilder,
    codeBlock: vi.fn((text: string) => `\`\`\`\n${text}\n\`\`\``),
  };
});

vi.mock("../../git-manager.ts", () => ({
  getCurrentBranch: vi.fn(),
  getStatus: vi.fn(),
  getRecentLogs: vi.fn(),
  getDiff: vi.fn(),
  getDiffStat: vi.fn(),
  commitAndPush: vi.fn(),
  discardChanges: vi.fn(),
}));

vi.mock("../../project-manager.ts", () => ({
  default: {
    register: vi.fn(),
    get: vi.fn(),
    unregister: vi.fn(),
    list: vi.fn(),
  },
}));

vi.mock("../../claude-runner.ts", () => ({
  abortProcess: vi.fn(),
  resetSession: vi.fn(),
  getSessionInfo: vi.fn(),
}));

vi.mock("../../utils/discord.ts", () => ({
  sendLong: vi.fn(),
}));

vi.mock("../../utils/context.ts", () => ({
  getProjectChannelId: vi.fn((msg: any) => msg.channel.isThread() ? msg.channel.parentId : msg.channel.id),
  getContextId: vi.fn((msg: any) => msg.channel.id),
}));

import { COMMANDS } from "../../handlers/commands.ts";
import * as _git from "../../git-manager.ts";
import _projectManager from "../../project-manager.ts";
import { abortProcess as _abortProcess, resetSession as _resetSession, getSessionInfo } from "../../claude-runner.ts";

const git = vi.mocked(_git);
const projectManager = vi.mocked(_projectManager);
const abortProcess = vi.mocked(_abortProcess);
const resetSession = vi.mocked(_resetSession);

function createMockMessage(content = "", channelId = "test-channel", { isThread = false, parentId = null as string | null } = {}) {
  return {
    content,
    author: { bot: false, id: "111", tag: "user#0001" },
    channel: { id: channelId, isThread: () => isThread, parentId, send: vi.fn() },
    reply: vi.fn().mockResolvedValue({}),
    react: vi.fn().mockResolvedValue({}),
    reactions: { removeAll: vi.fn().mockResolvedValue({}) },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("COMMANDS", () => {
  it("has all expected command keys", () => {
    const expectedKeys = [
      "!help", "!register", "!unregister", "!projects",
      "!status", "!log", "!diff", "!commit",
      "!discard", "!abort", "!reset", "!session", "!close",
      "!self", "!restart",
    ];
    expect(Object.keys(COMMANDS)).toEqual(expectedKeys);
  });

  it("all values are functions", () => {
    Object.values(COMMANDS).forEach((handler) => {
      expect(typeof handler).toBe("function");
    });
  });
});

describe("!help", () => {
  it("replies with embed", async () => {
    const msg = createMockMessage("!help");
    await COMMANDS["!help"](msg as any);
    expect(msg.reply).toHaveBeenCalledWith(
      expect.objectContaining({ embeds: expect.any(Array) })
    );
  });
});

describe("!register", () => {
  it("registers project and replies", async () => {
    const msg = createMockMessage("!register my-app /path/to/app");
    projectManager.register.mockReturnValue({ name: "my-app", path: "/path/to/app", branch: "main" });
    await COMMANDS["!register"](msg as any);
    expect(projectManager.register).toHaveBeenCalledWith("test-channel", "my-app", "/path/to/app");
    expect(msg.reply).toHaveBeenCalledWith(expect.stringContaining("my-app"));
  });

  it("replies with error on missing args", async () => {
    const msg = createMockMessage("!register");
    await COMMANDS["!register"](msg as any);
    expect(msg.reply).toHaveBeenCalledWith(expect.stringContaining("使い方"));
  });
});

describe("!status", () => {
  it("shows git status", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    git.getCurrentBranch.mockReturnValue("main");
    git.getStatus.mockReturnValue([{ status: "M", file: "index.js" }]);
    const msg = createMockMessage("!status");
    await COMMANDS["!status"](msg as any);
    expect(msg.reply).toHaveBeenCalledWith(expect.stringContaining("app"));
  });

  it("replies with error when no project", async () => {
    projectManager.get.mockReturnValue(null);
    const msg = createMockMessage("!status");
    await COMMANDS["!status"](msg as any);
    expect(msg.reply).toHaveBeenCalledWith(expect.stringContaining("登録されていません"));
  });
});

describe("!commit", () => {
  it("commits and replies", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    git.commitAndPush.mockReturnValue({ success: true, pushed: true, message: "done" });
    const msg = createMockMessage("!commit test message");
    await COMMANDS["!commit"](msg as any);
    expect(git.commitAndPush).toHaveBeenCalledWith("/app", "test message");
  });
});

describe("!abort", () => {
  it("calls abortProcess", async () => {
    abortProcess.mockReturnValue(true);
    const msg = createMockMessage("!abort");
    await COMMANDS["!abort"](msg as any);
    expect(abortProcess).toHaveBeenCalledWith("test-channel");
    expect(msg.reply).toHaveBeenCalledWith(expect.stringContaining("中断"));
  });
});

describe("!reset", () => {
  it("calls resetSession", async () => {
    const msg = createMockMessage("!reset");
    await COMMANDS["!reset"](msg as any);
    expect(resetSession).toHaveBeenCalledWith("test-channel");
  });
});
