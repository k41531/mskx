import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("fs", () => ({
  default: {
    existsSync: vi.fn(),
    mkdirSync: vi.fn(),
    appendFileSync: vi.fn(),
    readFileSync: vi.fn(),
  },
}));

vi.mock("../../utils/logger.ts", () => ({
  default: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

import fs from "fs";
import { recordModification, getRecentModifications } from "../../self/history.ts";
import type { ModificationRecord } from "../../types.ts";

const mockFs = vi.mocked(fs);

beforeEach(() => {
  vi.clearAllMocks();
});

const sampleRecord: ModificationRecord = {
  timestamp: Date.now(),
  prompt: "fix bug in handler",
  filesChanged: ["handlers/message.ts"],
  verified: true,
};

describe("recordModification", () => {
  it("creates data dir if it does not exist", () => {
    mockFs.existsSync.mockReturnValue(false);

    recordModification(sampleRecord);

    expect(mockFs.mkdirSync).toHaveBeenCalledWith(
      expect.any(String),
      { recursive: true }
    );
  });

  it("does not create data dir if it already exists", () => {
    mockFs.existsSync.mockReturnValue(true);

    recordModification(sampleRecord);

    expect(mockFs.mkdirSync).not.toHaveBeenCalled();
  });

  it("appends JSONL to history file", () => {
    mockFs.existsSync.mockReturnValue(true);

    recordModification(sampleRecord);

    expect(mockFs.appendFileSync).toHaveBeenCalledWith(
      expect.stringContaining("self-modifications.jsonl"),
      JSON.stringify(sampleRecord) + "\n"
    );
  });

  it("handles write errors gracefully (no throw)", () => {
    mockFs.existsSync.mockReturnValue(true);
    mockFs.appendFileSync.mockImplementation(() => {
      throw new Error("disk full");
    });

    // Should not throw
    expect(() => recordModification(sampleRecord)).not.toThrow();
  });

  it("handles mkdirSync errors gracefully (no throw)", () => {
    mockFs.existsSync.mockReturnValue(false);
    mockFs.mkdirSync.mockImplementation(() => {
      throw new Error("permission denied");
    });

    expect(() => recordModification(sampleRecord)).not.toThrow();
  });
});

describe("getRecentModifications", () => {
  it("returns empty array when file does not exist", () => {
    mockFs.existsSync.mockReturnValue(false);

    const result = getRecentModifications();

    expect(result).toEqual([]);
  });

  it("returns last N records in reverse order", () => {
    const records: ModificationRecord[] = [
      { timestamp: 1, prompt: "first", filesChanged: ["a.ts"], verified: true },
      { timestamp: 2, prompt: "second", filesChanged: ["b.ts"], verified: true },
      { timestamp: 3, prompt: "third", filesChanged: ["c.ts"], verified: false },
    ];
    const fileContent = records.map((r) => JSON.stringify(r)).join("\n");

    mockFs.existsSync.mockReturnValue(true);
    mockFs.readFileSync.mockReturnValue(fileContent);

    const result = getRecentModifications(2);

    expect(result).toHaveLength(2);
    // Reverse order: most recent first
    expect(result[0].prompt).toBe("third");
    expect(result[1].prompt).toBe("second");
  });

  it("defaults to 10 records", () => {
    const records: ModificationRecord[] = Array.from({ length: 15 }, (_, i) => ({
      timestamp: i,
      prompt: `task-${i}`,
      filesChanged: [`file-${i}.ts`],
      verified: true,
    }));
    const fileContent = records.map((r) => JSON.stringify(r)).join("\n");

    mockFs.existsSync.mockReturnValue(true);
    mockFs.readFileSync.mockReturnValue(fileContent);

    const result = getRecentModifications();

    expect(result).toHaveLength(10);
    // Most recent first (index 14, 13, 12, ...)
    expect(result[0].prompt).toBe("task-14");
    expect(result[9].prompt).toBe("task-5");
  });

  it("returns all records when fewer than count exist", () => {
    const records: ModificationRecord[] = [
      { timestamp: 1, prompt: "only", filesChanged: ["a.ts"], verified: true },
    ];
    const fileContent = records.map((r) => JSON.stringify(r)).join("\n");

    mockFs.existsSync.mockReturnValue(true);
    mockFs.readFileSync.mockReturnValue(fileContent);

    const result = getRecentModifications(5);

    expect(result).toHaveLength(1);
    expect(result[0].prompt).toBe("only");
  });

  it("handles read errors gracefully (returns empty array)", () => {
    mockFs.existsSync.mockReturnValue(true);
    mockFs.readFileSync.mockImplementation(() => {
      throw new Error("read error");
    });

    const result = getRecentModifications();

    expect(result).toEqual([]);
  });

  it("filters out empty lines", () => {
    const record: ModificationRecord = {
      timestamp: 1,
      prompt: "task",
      filesChanged: ["a.ts"],
      verified: true,
    };
    // File content with trailing newline and blank lines
    const fileContent = JSON.stringify(record) + "\n\n";

    mockFs.existsSync.mockReturnValue(true);
    mockFs.readFileSync.mockReturnValue(fileContent);

    const result = getRecentModifications();

    expect(result).toHaveLength(1);
    expect(result[0].prompt).toBe("task");
  });
});
