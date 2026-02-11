import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../config.ts", () => ({
  BOT_ROOT: "/home/bot/discord-agent",
}));

// Logger mock to suppress output
vi.mock("../../utils/logger.ts", () => ({
  default: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

import { isSelfReferential, getSelfImprovementPrompt } from "../../self/detector.ts";

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("isSelfReferential", () => {
  it("returns true when projectPath matches BOT_ROOT", () => {
    expect(isSelfReferential("/home/bot/discord-agent")).toBe(true);
  });

  it("returns true when projectPath has trailing slash", () => {
    expect(isSelfReferential("/home/bot/discord-agent/")).toBe(true);
  });

  it("returns true when projectPath is relative equivalent", () => {
    expect(isSelfReferential("/home/bot/discord-agent/./")).toBe(true);
  });

  it("returns true when projectPath uses .. to resolve to BOT_ROOT", () => {
    expect(isSelfReferential("/home/bot/discord-agent/subdir/..")).toBe(true);
  });

  it("returns false for a completely different path", () => {
    expect(isSelfReferential("/home/bot/other-project")).toBe(false);
  });

  it("returns false for partial match (subdir of BOT_ROOT)", () => {
    expect(isSelfReferential("/home/bot/discord-agent/subdir")).toBe(false);
  });

  it("returns false for parent of BOT_ROOT", () => {
    expect(isSelfReferential("/home/bot")).toBe(false);
  });

  it("returns false for path with similar prefix", () => {
    expect(isSelfReferential("/home/bot/discord-agent-v2")).toBe(false);
  });
});

describe("getSelfImprovementPrompt", () => {
  it("returns a string", () => {
    const prompt = getSelfImprovementPrompt();
    expect(typeof prompt).toBe("string");
  });

  it("contains mcp__self__verify reference", () => {
    const prompt = getSelfImprovementPrompt();
    expect(prompt).toContain("mcp__self__verify");
  });

  it("contains launcher.js protection notice", () => {
    const prompt = getSelfImprovementPrompt();
    expect(prompt).toContain("launcher.js");
  });

  it("contains index.js protection notice", () => {
    const prompt = getSelfImprovementPrompt();
    expect(prompt).toContain("index.js");
  });

  it("contains .env protection notice", () => {
    const prompt = getSelfImprovementPrompt();
    expect(prompt).toContain(".env");
  });

  it("contains mcp__self__safe_restart reference", () => {
    const prompt = getSelfImprovementPrompt();
    expect(prompt).toContain("mcp__self__safe_restart");
  });
});
