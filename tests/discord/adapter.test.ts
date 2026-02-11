import { describe, it, expect } from "vitest";
import { getContextId, getProjectChannelId, buildThreadName } from "../../discord/adapter.ts";

function createMockChannel(id: string, { isThread = false, parentId = null as string | null } = {}) {
  return { id, isThread: () => isThread, parentId };
}

describe("getContextId", () => {
  it("returns channel ID for a regular channel", () => {
    const msg = { channel: createMockChannel("ch1") } as any;
    expect(getContextId(msg)).toBe("ch1");
  });

  it("returns thread ID for a thread", () => {
    const msg = { channel: createMockChannel("thread-1", { isThread: true, parentId: "ch1" }) } as any;
    expect(getContextId(msg)).toBe("thread-1");
  });
});

describe("getProjectChannelId", () => {
  it("returns channel ID for a regular channel", () => {
    const msg = { channel: createMockChannel("ch1") } as any;
    expect(getProjectChannelId(msg)).toBe("ch1");
  });

  it("returns parent channel ID for a thread", () => {
    const msg = { channel: createMockChannel("thread-1", { isThread: true, parentId: "ch1" }) } as any;
    expect(getProjectChannelId(msg)).toBe("ch1");
  });
});

describe("buildThreadName", () => {
  it("returns first line of prompt", () => {
    expect(buildThreadName("Hello world")).toBe("Hello world");
  });

  it("uses only the first line for multiline prompts", () => {
    expect(buildThreadName("First line\nSecond line\nThird")).toBe("First line");
  });

  it("returns default name for empty prompt", () => {
    expect(buildThreadName("")).toBe("Claude Code");
    expect(buildThreadName("   ")).toBe("Claude Code");
  });

  it("truncates long names with ellipsis", () => {
    const longName = "a".repeat(200);
    const result = buildThreadName(longName);
    expect(result.length).toBe(100);
    expect(result.endsWith("…")).toBe(true);
    expect(result.startsWith("a".repeat(99))).toBe(true);
  });

  it("does not truncate names at exactly the max length", () => {
    const exactName = "a".repeat(100);
    expect(buildThreadName(exactName)).toBe(exactName);
  });

  it("truncates names one character over the max", () => {
    const overName = "a".repeat(101);
    const result = buildThreadName(overName);
    expect(result.length).toBe(100);
    expect(result.endsWith("…")).toBe(true);
  });
});
