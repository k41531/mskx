import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("discord.js", () => {
  function EmbedBuilder() {
    this.setTitle = vi.fn().mockReturnValue(this);
    this.setDescription = vi.fn().mockReturnValue(this);
    this.addFields = vi.fn().mockReturnValue(this);
    this.setColor = vi.fn().mockReturnValue(this);
    this.setTimestamp = vi.fn().mockReturnValue(this);
  }
  return {
    EmbedBuilder,
    codeBlock: vi.fn((text) => `\`\`\`\n${text}\n\`\`\``),
  };
});

vi.mock("../../git-manager.js", () => ({
  getCurrentBranch: vi.fn(),
  getStatus: vi.fn(),
  getRecentLogs: vi.fn(),
  getDiff: vi.fn(),
  getDiffStat: vi.fn(),
  commitAndPush: vi.fn(),
  discardChanges: vi.fn(),
}));

vi.mock("../../project-manager.js", () => ({
  default: {
    register: vi.fn(),
    get: vi.fn(),
    unregister: vi.fn(),
    list: vi.fn(),
  },
}));

vi.mock("../../claude-runner.js", () => ({
  abortProcess: vi.fn(),
  resetSession: vi.fn(),
  getSessionInfo: vi.fn(),
}));

vi.mock("../../utils/discord.js", () => ({
  sendLong: vi.fn(),
}));

vi.mock("../../utils/context.js", () => ({
  getProjectChannelId: vi.fn((msg) => msg.channel.isThread() ? msg.channel.parentId : msg.channel.id),
  getContextId: vi.fn((msg) => msg.channel.id),
}));

import { COMMANDS } from "../../handlers/commands.js";
import * as git from "../../git-manager.js";
import projectManager from "../../project-manager.js";
import { abortProcess, resetSession, getSessionInfo } from "../../claude-runner.js";

function createMockMessage(content = "", channelId = "test-channel", { isThread = false, parentId = null } = {}) {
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
    await COMMANDS["!help"](msg);
    expect(msg.reply).toHaveBeenCalledWith(
      expect.objectContaining({ embeds: expect.any(Array) })
    );
  });
});

describe("!register", () => {
  it("registers project and replies", async () => {
    const msg = createMockMessage("!register my-app /path/to/app");
    projectManager.register.mockReturnValue({ name: "my-app", path: "/path/to/app", branch: "main" });
    await COMMANDS["!register"](msg);
    expect(projectManager.register).toHaveBeenCalledWith("test-channel", "my-app", "/path/to/app");
    expect(msg.reply).toHaveBeenCalledWith(expect.stringContaining("my-app"));
  });

  it("replies with error on missing args", async () => {
    const msg = createMockMessage("!register");
    await COMMANDS["!register"](msg);
    expect(msg.reply).toHaveBeenCalledWith(expect.stringContaining("使い方"));
  });
});

describe("!status", () => {
  it("shows git status", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    git.getCurrentBranch.mockReturnValue("main");
    git.getStatus.mockReturnValue([{ status: "M", file: "index.js" }]);
    const msg = createMockMessage("!status");
    await COMMANDS["!status"](msg);
    expect(msg.reply).toHaveBeenCalledWith(expect.stringContaining("app"));
  });

  it("replies with error when no project", async () => {
    projectManager.get.mockReturnValue(null);
    const msg = createMockMessage("!status");
    await COMMANDS["!status"](msg);
    expect(msg.reply).toHaveBeenCalledWith(expect.stringContaining("登録されていません"));
  });
});

describe("!commit", () => {
  it("commits and replies", async () => {
    projectManager.get.mockReturnValue({ name: "app", path: "/app" });
    git.commitAndPush.mockReturnValue({ success: true, message: "done" });
    const msg = createMockMessage("!commit test message");
    await COMMANDS["!commit"](msg);
    expect(git.commitAndPush).toHaveBeenCalledWith("/app", "test message");
  });
});

describe("!abort", () => {
  it("calls abortProcess", async () => {
    abortProcess.mockReturnValue(true);
    const msg = createMockMessage("!abort");
    await COMMANDS["!abort"](msg);
    expect(abortProcess).toHaveBeenCalledWith("test-channel");
    expect(msg.reply).toHaveBeenCalledWith(expect.stringContaining("中断"));
  });
});

describe("!reset", () => {
  it("calls resetSession", async () => {
    const msg = createMockMessage("!reset");
    await COMMANDS["!reset"](msg);
    expect(resetSession).toHaveBeenCalledWith("test-channel");
  });
});
