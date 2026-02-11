import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock the SDK before import
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: vi.fn(),
  createSdkMcpServer: vi.fn(() => ({ type: "sdk", name: "discord" })),
  tool: vi.fn((_name, _desc, _schema, handler) => ({ name: _name, handler })),
}));

vi.mock("zod/v4", () => ({
  z: { string: () => ({ describe: () => ({}) }) },
}));

vi.mock("../../discord/question-bridge.ts", () => ({
  askQuestion: vi.fn(),
}));

vi.mock("../../agent/session-store.ts", () => ({
  loadSessions: vi.fn(() => new Map()),
  saveSessions: vi.fn(),
}));

import { query as _query, createSdkMcpServer } from "@anthropic-ai/claude-agent-sdk";
import { saveSessions as _saveSessions } from "../../agent/session-store.ts";

const query = vi.mocked(_query) as any;
const saveSessions = vi.mocked(_saveSessions);
import {
  runTask,
  abortProcess,
  resetSession,
  getSessionInfo,
  isRunning,
  abortAllSessions,
  getActiveSessions,
} from "../../agent/runner.ts";

/**
 * Helper: create a mock async iterable that yields the given messages
 */
function mockQueryResult(messages: Record<string, unknown>[]): any {
  return {
    [Symbol.asyncIterator]() {
      let i = 0;
      return {
        async next() {
          if (i < messages.length) {
            return { value: messages[i++], done: false };
          }
          return { done: true };
        },
      };
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  // Clean up sessions between tests
  resetSession("test-channel");
  resetSession("ch1");
  resetSession("ch2");
});

describe("runTask", () => {
  it("returns success with output on successful query", async () => {
    query.mockReturnValue(
      mockQueryResult([
        { type: "system", subtype: "init", session_id: "sess-1" },
        {
          type: "result",
          subtype: "success",
          session_id: "sess-1",
          result: "Done! Created the file.",
          total_cost_usd: 0.05,
          num_turns: 3,
        },
      ])
    );

    const result = await runTask({ prompt: "create a file", cwd: "/project",
      contextId: "test-channel",
    });

    expect(result.success).toBe(true);
    expect(result.output).toBe("Done! Created the file.");
    expect(result.costUsd).toBe(0.05);
    expect(result.numTurns).toBe(3);
  });

  it("passes correct options to query", async () => {
    query.mockReturnValue(
      mockQueryResult([
        { type: "system", subtype: "init", session_id: "sess-1" },
        { type: "result", subtype: "success", session_id: "sess-1", result: "ok" },
      ])
    );

    await runTask({ prompt: "test prompt", cwd: "/my/project", contextId: "test-channel" });

    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: "test prompt",
        options: expect.objectContaining({
          cwd: "/my/project",
          maxTurns: 30,
          permissionMode: "bypassPermissions",
          allowDangerouslySkipPermissions: true,
        }),
      })
    );
  });

  it("returns error on non-success result", async () => {
    query.mockReturnValue(
      mockQueryResult([
        { type: "system", subtype: "init", session_id: "sess-1" },
        {
          type: "result",
          subtype: "error",
          session_id: "sess-1",
          result: "Something went wrong",
          total_cost_usd: 0.01,
          num_turns: 1,
        },
      ])
    );

    const result = await runTask({ prompt: "do something", cwd: "/project",
      contextId: "test-channel",
    });

    expect(result.success).toBe(false);
    expect(result.error).toBe("Something went wrong");
  });

  it("prevents concurrent execution for same channel", async () => {
    // Create a query that never resolves
    let resolveQuery: () => void;
    const pendingQuery = new Promise<void>((resolve) => {
      resolveQuery = resolve;
    });

    query.mockReturnValue({
      [Symbol.asyncIterator]() {
        return {
          async next() {
            await pendingQuery;
            return { done: true };
          },
        };
      },
    });

    // Start first execution (don't await)
    const first = runTask({ prompt: "task 1", cwd: "/project", contextId: "ch1" });

    // Wait a tick for the first call to set running=true
    await new Promise((r) => setTimeout(r, 10));

    // Second execution should be rejected immediately
    const second = await runTask({ prompt: "task 2", cwd: "/project", contextId: "ch1" });
    expect(second.success).toBe(false);
    expect(second.error).toBe("前のタスクがまだ実行中です");

    // Clean up
    resolveQuery!();
    await first;
  });

  it("resumes session when sessionId exists", async () => {
    // First call to establish session
    query.mockReturnValue(
      mockQueryResult([
        { type: "system", subtype: "init", session_id: "sess-abc" },
        { type: "result", subtype: "success", session_id: "sess-abc", result: "done" },
      ])
    );
    await runTask({ prompt: "first", cwd: "/project", contextId: "test-channel" });

    // Second call should include resume
    query.mockReturnValue(
      mockQueryResult([
        { type: "result", subtype: "success", session_id: "sess-abc", result: "continued" },
      ])
    );
    await runTask({ prompt: "second", cwd: "/project", contextId: "test-channel" });

    const secondCall = query.mock.calls[1][0];
    expect(secondCall.options.resume).toBe("sess-abc");
  });

  it("sets running to false after completion", async () => {
    query.mockReturnValue(
      mockQueryResult([
        { type: "system", subtype: "init", session_id: "sess-1" },
        { type: "result", subtype: "success", session_id: "sess-1", result: "ok" },
      ])
    );

    await runTask({ prompt: "test", cwd: "/project", contextId: "test-channel" });
    expect(isRunning("test-channel")).toBe(false);
  });

  it("sets running to false even on error", async () => {
    query.mockImplementation(() => {
      throw new Error("unexpected error");
    });

    await runTask({ prompt: "test", cwd: "/project", contextId: "test-channel" });
    expect(isRunning("test-channel")).toBe(false);
  });

  it("retries once on stale session error", async () => {
    let callCount = 0;
    query.mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        throw new Error("no conversation found for session");
      }
      return mockQueryResult([
        { type: "system", subtype: "init", session_id: "sess-new" },
        { type: "result", subtype: "success", session_id: "sess-new", result: "retried" },
      ]);
    });

    const result = await runTask({ prompt: "test", cwd: "/project", contextId: "test-channel" });
    expect(result.success).toBe(true);
    expect(result.output).toBe("retried");
    expect(callCount).toBe(2);
  });

  it("does not retry more than once", async () => {
    query.mockImplementation(() => {
      throw new Error("no conversation found for session");
    });

    const result = await runTask({ prompt: "test", cwd: "/project", contextId: "test-channel" });
    expect(result.success).toBe(false);
    expect(result.error).toContain("no conversation found");
  });

  it("creates MCP server when channel is provided", async () => {
    query.mockReturnValue(
      mockQueryResult([
        { type: "system", subtype: "init", session_id: "sess-1" },
        { type: "result", subtype: "success", session_id: "sess-1", result: "ok" },
      ])
    );

    const mockChannel = { id: "test-channel", askQuestion: vi.fn(), cancel: vi.fn() } as any;
    await runTask({ prompt: "test", cwd: "/project", contextId: "test-channel", questionChannel: mockChannel });

    expect(createSdkMcpServer).toHaveBeenCalledWith(
      expect.objectContaining({ name: "discord" })
    );
    const opts = query.mock.calls[0][0].options;
    expect(opts.mcpServers).toBeDefined();
    expect(opts.systemPrompt).toBeDefined();
  });

  it("does not create MCP server when channel is not provided", async () => {
    query.mockReturnValue(
      mockQueryResult([
        { type: "system", subtype: "init", session_id: "sess-1" },
        { type: "result", subtype: "success", session_id: "sess-1", result: "ok" },
      ])
    );

    await runTask({ prompt: "test", cwd: "/project", contextId: "test-channel" });

    expect(createSdkMcpServer).not.toHaveBeenCalled();
    const opts = query.mock.calls[0][0].options;
    expect(opts.mcpServers).toBeUndefined();
  });

  it("cancels pending question on completion", async () => {
    query.mockReturnValue(
      mockQueryResult([
        { type: "result", subtype: "success", session_id: "s1", result: "ok" },
      ])
    );

    const mockChannel = { id: "test-channel", askQuestion: vi.fn(), cancel: vi.fn() } as any;
    await runTask({ prompt: "test", cwd: "/project", contextId: "test-channel", questionChannel: mockChannel });
    expect(mockChannel.cancel).toHaveBeenCalled();
  });

  it("calls onProgress with assistant text", async () => {
    query.mockReturnValue(
      mockQueryResult([
        { type: "system", subtype: "init", session_id: "sess-1" },
        {
          type: "assistant",
          message: { content: [{ type: "text", text: "Hello from Claude" }] },
          session_id: "sess-1",
        },
        { type: "result", subtype: "success", session_id: "sess-1", result: "Hello from Claude" },
      ])
    );

    const onProgress = vi.fn();
    await runTask({ prompt: "test", cwd: "/project", contextId: "test-channel", onProgress });

    expect(onProgress).toHaveBeenCalledWith({ type: "assistant", text: "Hello from Claude" });
  });

  it("calls onProgress with tool detail from assistant tool_use block", async () => {
    query.mockReturnValue(
      mockQueryResult([
        { type: "system", subtype: "init", session_id: "sess-1" },
        {
          type: "assistant",
          message: {
            content: [
              { type: "text", text: "Let me read that file." },
              { type: "tool_use", name: "Read", input: { file_path: "/src/index.js" } },
            ],
          },
          session_id: "sess-1",
        },
        { type: "result", subtype: "success", session_id: "sess-1", result: "ok" },
      ])
    );

    const onProgress = vi.fn();
    await runTask({ prompt: "test", cwd: "/project", contextId: "test-channel", onProgress });

    expect(onProgress).toHaveBeenCalledWith({ type: "tool", summary: "🔧 Read: /src/index.js" });
    expect(onProgress).toHaveBeenCalledWith({ type: "assistant", text: "Let me read that file." });
  });

  it("calls onProgress with tool name only when no detail available", async () => {
    query.mockReturnValue(
      mockQueryResult([
        { type: "system", subtype: "init", session_id: "sess-1" },
        {
          type: "assistant",
          message: {
            content: [
              { type: "tool_use", name: "Glob", input: {} },
            ],
          },
          session_id: "sess-1",
        },
        { type: "result", subtype: "success", session_id: "sess-1", result: "ok" },
      ])
    );

    const onProgress = vi.fn();
    await runTask({ prompt: "test", cwd: "/project", contextId: "test-channel", onProgress });

    expect(onProgress).toHaveBeenCalledWith({ type: "tool", summary: "🔧 Glob" });
  });

  it("calls onProgress with tool use summary", async () => {
    query.mockReturnValue(
      mockQueryResult([
        { type: "system", subtype: "init", session_id: "sess-1" },
        {
          type: "tool_use_summary",
          summary: "Read src/index.js",
          preceding_tool_use_ids: [],
          session_id: "sess-1",
        },
        { type: "result", subtype: "success", session_id: "sess-1", result: "ok" },
      ])
    );

    const onProgress = vi.fn();
    await runTask({ prompt: "test", cwd: "/project", contextId: "test-channel", onProgress });

    expect(onProgress).toHaveBeenCalledWith({ type: "tool", summary: "Read src/index.js" });
  });

  it("does not call onProgress when not provided", async () => {
    query.mockReturnValue(
      mockQueryResult([
        { type: "system", subtype: "init", session_id: "sess-1" },
        {
          type: "assistant",
          message: { content: [{ type: "text", text: "Hello" }] },
          session_id: "sess-1",
        },
        { type: "result", subtype: "success", session_id: "sess-1", result: "ok" },
      ])
    );

    // Should not throw even without onProgress
    const result = await runTask({ prompt: "test", cwd: "/project", contextId: "test-channel" });
    expect(result.success).toBe(true);
  });

  it("handles abort error", async () => {
    query.mockImplementation(() => {
      const err = new Error("aborted");
      err.name = "AbortError";
      throw err;
    });

    const result = await runTask({ prompt: "test", cwd: "/project", contextId: "test-channel" });
    expect(result.success).toBe(false);
    expect(result.error).toContain("中断されました");
  });
});

describe("abortProcess", () => {
  it("returns true and aborts when session is running", async () => {
    let resolveQuery: () => void;
    (query as any).mockReturnValue({
      [Symbol.asyncIterator]() {
        return {
          async next() {
            await new Promise<void>((r) => { resolveQuery = r; });
            return { done: true };
          },
        };
      },
    });

    const execution = runTask({ prompt: "task", cwd: "/project", contextId: "ch1" });
    await new Promise((r) => setTimeout(r, 10));

    const aborted = abortProcess("ch1");
    expect(aborted).toBe(true);

    resolveQuery!();
    await execution;
  });

  it("returns false when no session exists", () => {
    expect(abortProcess("nonexistent")).toBe(false);
  });

  it("returns false when session is not running", async () => {
    query.mockReturnValue(
      mockQueryResult([
        { type: "result", subtype: "success", session_id: "s1", result: "ok" },
      ])
    );
    await runTask({ prompt: "test", cwd: "/project", contextId: "ch1" });
    expect(abortProcess("ch1")).toBe(false);
  });
});

describe("resetSession", () => {
  it("deletes session from map", async () => {
    query.mockReturnValue(
      mockQueryResult([
        { type: "result", subtype: "success", session_id: "s1", result: "ok" },
      ])
    );
    await runTask({ prompt: "test", cwd: "/project", contextId: "ch1" });
    expect(getSessionInfo("ch1")).not.toBeNull();

    resetSession("ch1");
    expect(getSessionInfo("ch1")).toBeNull();
  });
});

describe("getSessionInfo", () => {
  it("returns null for unknown channel", () => {
    expect(getSessionInfo("unknown")).toBeNull();
  });

  it("returns session info with correct fields", async () => {
    query.mockReturnValue(
      mockQueryResult([
        { type: "system", subtype: "init", session_id: "sess-info" },
        { type: "result", subtype: "success", session_id: "sess-info", result: "ok" },
      ])
    );
    await runTask({ prompt: "test", cwd: "/project", contextId: "ch1" });

    const info = getSessionInfo("ch1");
    expect(info).toEqual(
      expect.objectContaining({
        sessionId: "sess-info",
        running: false,
      })
    );
    expect(info!.lastActivity).toBeDefined();
    expect(typeof info!.idleMinutes).toBe("number");
  });
});

describe("isRunning", () => {
  it("returns false when no session exists", () => {
    expect(isRunning("unknown")).toBe(false);
  });

  it("returns false when session is not running", async () => {
    query.mockReturnValue(
      mockQueryResult([
        { type: "result", subtype: "success", session_id: "s1", result: "ok" },
      ])
    );
    await runTask({ prompt: "test", cwd: "/project", contextId: "ch1" });
    expect(isRunning("ch1")).toBe(false);
  });
});

describe("abortAllSessions", () => {
  it("aborts all running sessions", async () => {
    const resolvers: Array<() => void> = [];
    (query as any).mockReturnValue({
      [Symbol.asyncIterator]() {
        return {
          async next() {
            await new Promise<void>((r) => resolvers.push(r));
            return { done: true };
          },
        };
      },
    });

    const exec1 = runTask({ prompt: "task1", cwd: "/p1", contextId: "ch1" });
    const exec2 = runTask({ prompt: "task2", cwd: "/p2", contextId: "ch2" });
    await new Promise((r) => setTimeout(r, 10));

    abortAllSessions();

    // Clean up
    resolvers.forEach((r) => r());
    await Promise.allSettled([exec1, exec2]);
  });
});

describe("session persistence", () => {
  it("calls saveSessions when sessionId is captured on init", async () => {
    query.mockReturnValue(
      mockQueryResult([
        { type: "system", subtype: "init", session_id: "sess-new" },
        { type: "result", subtype: "success", session_id: "sess-new", result: "ok" },
      ])
    );

    await runTask({ prompt: "test", cwd: "/project", contextId: "test-channel" });

    expect(saveSessions).toHaveBeenCalled();
  });

  it("calls saveSessions on resetSession", async () => {
    query.mockReturnValue(
      mockQueryResult([
        { type: "result", subtype: "success", session_id: "s1", result: "ok" },
      ])
    );
    await runTask({ prompt: "test", cwd: "/project", contextId: "ch1" });

    saveSessions.mockClear();
    resetSession("ch1");

    expect(saveSessions).toHaveBeenCalled();
  });

  it("calls saveSessions when stale session is cleared", async () => {
    // First call establishes a session
    query.mockReturnValueOnce(
      mockQueryResult([
        { type: "system", subtype: "init", session_id: "sess-old" },
        { type: "result", subtype: "success", session_id: "sess-old", result: "ok" },
      ])
    );
    await runTask({ prompt: "first", cwd: "/project", contextId: "test-channel" });

    saveSessions.mockClear();

    // Second call triggers stale session error then retries
    let callCount = 0;
    query.mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        throw new Error("no conversation found for session");
      }
      return mockQueryResult([
        { type: "system", subtype: "init", session_id: "sess-fresh" },
        { type: "result", subtype: "success", session_id: "sess-fresh", result: "retried" },
      ]);
    });

    await runTask({ prompt: "second", cwd: "/project", contextId: "test-channel" });

    // saveSessions should be called: once for clearing stale sessionId, once for new init
    expect(saveSessions).toHaveBeenCalled();
  });
});

// NOTE: setInterval for session cleanup (30-min idle) is registered at module load time
// with real timers, making it untestable with vi.useFakeTimers().
// This will become testable after config.js extraction enables dependency injection.
