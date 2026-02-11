import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("fs", () => ({
  default: {
    existsSync: vi.fn(),
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
    renameSync: vi.fn(),
    mkdirSync: vi.fn(),
  },
}));

vi.mock("../../utils/logger.ts", () => ({
  default: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

import _fs from "fs";
import { loadSessions, saveSessions } from "../../agent/session-store.ts";

const fs = vi.mocked(_fs);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("loadSessions", () => {
  it("returns empty Map when file does not exist", () => {
    fs.existsSync.mockReturnValue(false);

    const result = loadSessions(30 * 60 * 1000);

    expect(result).toBeInstanceOf(Map);
    expect(result.size).toBe(0);
  });

  it("parses valid JSON and returns Map", () => {
    const now = Date.now();
    const data = {
      ch1: { sessionId: "sess-1", lastActivity: now - 1000 },
      ch2: { sessionId: "sess-2", lastActivity: now - 2000 },
    };
    fs.existsSync.mockReturnValue(true);
    fs.readFileSync.mockReturnValue(JSON.stringify(data));

    const result = loadSessions(30 * 60 * 1000);

    expect(result.size).toBe(2);
    expect(result.get("ch1")).toEqual(data.ch1);
    expect(result.get("ch2")).toEqual(data.ch2);
  });

  it("filters out stale sessions exceeding timeout", () => {
    const now = Date.now();
    const data = {
      fresh: { sessionId: "sess-1", lastActivity: now - 1000 },
      stale: { sessionId: "sess-2", lastActivity: now - 60 * 60 * 1000 },
    };
    fs.existsSync.mockReturnValue(true);
    fs.readFileSync.mockReturnValue(JSON.stringify(data));

    const result = loadSessions(30 * 60 * 1000);

    expect(result.size).toBe(1);
    expect(result.has("fresh")).toBe(true);
    expect(result.has("stale")).toBe(false);
  });

  it("filters entries without sessionId", () => {
    const now = Date.now();
    const data = {
      valid: { sessionId: "sess-1", lastActivity: now },
      noId: { sessionId: null, lastActivity: now },
      empty: { lastActivity: now },
    };
    fs.existsSync.mockReturnValue(true);
    fs.readFileSync.mockReturnValue(JSON.stringify(data));

    const result = loadSessions(30 * 60 * 1000);

    expect(result.size).toBe(1);
    expect(result.has("valid")).toBe(true);
  });

  it("returns empty Map on corrupt JSON without throwing", () => {
    fs.existsSync.mockReturnValue(true);
    fs.readFileSync.mockReturnValue("not valid json{{{");

    const result = loadSessions(30 * 60 * 1000);

    expect(result).toBeInstanceOf(Map);
    expect(result.size).toBe(0);
  });

  it("returns empty Map on read error without throwing", () => {
    fs.existsSync.mockReturnValue(true);
    fs.readFileSync.mockImplementation(() => {
      throw new Error("EACCES: permission denied");
    });

    const result = loadSessions(30 * 60 * 1000);

    expect(result).toBeInstanceOf(Map);
    expect(result.size).toBe(0);
  });
});

describe("saveSessions", () => {
  it("writes to tmp file then renames atomically", () => {
    fs.existsSync.mockReturnValue(true);

    const sessions = new Map([
      ["ch1", { sessionId: "sess-1", lastActivity: 1000, running: true, abortController: {} }],
    ]) as any;

    saveSessions(sessions);

    expect(fs.writeFileSync).toHaveBeenCalledTimes(1);
    const [tmpPath, content] = fs.writeFileSync.mock.calls[0] as [string, string];
    expect(tmpPath).toMatch(/sessions\.json\.tmp$/);

    const written = JSON.parse(content);
    expect(written.ch1).toEqual({ sessionId: "sess-1", lastActivity: 1000 });
    expect(written.ch1.running).toBeUndefined();
    expect(written.ch1.abortController).toBeUndefined();

    expect(fs.renameSync).toHaveBeenCalledTimes(1);
    const [from, to] = fs.renameSync.mock.calls[0] as [string, string];
    expect(from).toMatch(/sessions\.json\.tmp$/);
    expect(to).toMatch(/sessions\.json$/);
    expect(to).not.toMatch(/\.tmp$/);
  });

  it("skips entries with null sessionId", () => {
    fs.existsSync.mockReturnValue(true);

    const sessions = new Map([
      ["ch1", { sessionId: "sess-1", lastActivity: 1000 }],
      ["ch2", { sessionId: null, lastActivity: 2000 }],
    ]) as any;

    saveSessions(sessions);

    const written = JSON.parse(fs.writeFileSync.mock.calls[0][1] as string);
    expect(Object.keys(written)).toEqual(["ch1"]);
  });

  it("creates data directory if it does not exist", () => {
    fs.existsSync.mockReturnValue(false);

    saveSessions(new Map([["ch1", { sessionId: "s1", lastActivity: 1 }]]) as any);

    expect(fs.mkdirSync).toHaveBeenCalledWith(expect.stringMatching(/data$/), {
      recursive: true,
    });
  });

  it("does not throw on write error", () => {
    fs.existsSync.mockReturnValue(true);
    fs.writeFileSync.mockImplementation(() => {
      throw new Error("ENOSPC: no space left");
    });

    expect(() => {
      saveSessions(new Map([["ch1", { sessionId: "s1", lastActivity: 1 }]]) as any);
    }).not.toThrow();
  });
});
