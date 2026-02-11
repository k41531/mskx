import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("child_process", () => ({
  execSync: vi.fn(),
  execFileSync: vi.fn(),
}));

import { execSync as _execSync, execFileSync as _execFileSync } from "child_process";

const execSync = vi.mocked(_execSync);
const execFileSync = vi.mocked(_execFileSync);
import {
  isGitRepo,
  getStatus,
  getDiff,
  getDiffStat,
  commitAndPush,
  getCurrentBranch,
  getRecentLogs,
  discardChanges,
} from "../git.ts";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("isGitRepo", () => {
  it("returns true when git rev-parse succeeds", () => {
    execSync.mockReturnValue("true\n");
    expect(isGitRepo("/some/path")).toBe(true);
    expect(execSync).toHaveBeenCalledWith("git rev-parse --is-inside-work-tree", {
      cwd: "/some/path",
      encoding: "utf-8",
      timeout: 30000,
    });
  });

  it("returns false when git rev-parse throws", () => {
    execSync.mockImplementation(() => {
      throw new Error("not a git repo");
    });
    expect(isGitRepo("/not/a/repo")).toBe(false);
  });
});

describe("getStatus", () => {
  it("returns empty array when no changes", () => {
    execSync.mockReturnValue("");
    expect(getStatus("/repo")).toEqual([]);
  });

  it("parses single line correctly", () => {
    execSync.mockReturnValue("M  src/index.js\n");
    expect(getStatus("/repo")).toEqual([
      { status: "M", file: "src/index.js" },
    ]);
  });

  it("parses multiple lines correctly", () => {
    execSync.mockReturnValue("M  file1.js\n?? file2.js\nA  file3.js\n");
    const result = getStatus("/repo");
    expect(result).toHaveLength(3);
    expect(result[0]).toEqual({ status: "M", file: "file1.js" });
    expect(result[1]).toEqual({ status: "??", file: "file2.js" });
    expect(result[2]).toEqual({ status: "A", file: "file3.js" });
  });
});

describe("getDiff", () => {
  it("returns diff output when changes exist", () => {
    execSync.mockReturnValue("diff --git a/file.js b/file.js\n+added line\n");
    expect(getDiff("/repo")).toBe("diff --git a/file.js b/file.js\n+added line");
  });

  it("falls back to listing untracked files when diff is empty", () => {
    execSync
      .mockReturnValueOnce("") // git diff HEAD
      .mockReturnValueOnce("new-file.js\n"); // git ls-files --others
    expect(getDiff("/repo")).toBe("新規ファイル:\nnew-file.js");
  });

  it("returns '変更なし' when no diff and no untracked files", () => {
    execSync
      .mockReturnValueOnce("") // git diff HEAD
      .mockReturnValueOnce(""); // git ls-files --others
    expect(getDiff("/repo")).toBe("変更なし");
  });
});

describe("getDiffStat", () => {
  it("returns stat output combined with untracked files", () => {
    execSync
      .mockReturnValueOnce(" 1 file changed, 2 insertions(+)\n") // git diff HEAD --stat
      .mockReturnValueOnce("new.js\n"); // git ls-files --others
    const result = getDiffStat("/repo");
    expect(result).toContain("1 file changed");
    expect(result).toContain("新規ファイル (1件)");
    expect(result).toContain("+ new.js");
  });

  it("returns stat only when no untracked files", () => {
    execSync
      .mockReturnValueOnce(" 1 file changed\n")
      .mockReturnValueOnce("");
    const result = getDiffStat("/repo");
    expect(result).toContain("1 file changed");
    expect(result).not.toContain("新規ファイル");
  });

  it("returns '変更なし' when no changes at all", () => {
    execSync
      .mockReturnValueOnce("")
      .mockReturnValueOnce("");
    expect(getDiffStat("/repo")).toBe("変更なし");
  });

  it("returns error message on exception", () => {
    execSync.mockImplementation(() => {
      throw new Error("git error");
    });
    expect(getDiffStat("/repo")).toBe("差分の取得に失敗");
  });
});

describe("commitAndPush", () => {
  it("stages all files and commits with push", () => {
    execSync
      .mockReturnValueOnce("") // git add -A
      .mockReturnValueOnce("M file.js\n") // git status --porcelain
      .mockReturnValueOnce("pushed\n"); // git push
    execFileSync.mockReturnValueOnce(""); // git commit
    const result = commitAndPush("/repo", "test commit");
    expect(result.success).toBe(true);
    expect(result.message).toContain("コミット & プッシュ完了");
  });

  it("returns pushed:true on successful push", () => {
    execSync
      .mockReturnValueOnce("") // git add -A
      .mockReturnValueOnce("M file.js\n") // git status --porcelain
      .mockReturnValueOnce("pushed\n"); // git push
    execFileSync.mockReturnValueOnce(""); // git commit
    const result = commitAndPush("/repo", "test commit");
    expect(result.pushed).toBe(true);
  });

  it("returns success:false, pushed:false when no changes to commit", () => {
    execSync
      .mockReturnValueOnce("") // git add -A
      .mockReturnValueOnce(""); // git status --porcelain (empty)
    const result = commitAndPush("/repo", "test");
    expect(result.success).toBe(false);
    expect(result.pushed).toBe(false);
    expect(result.message).toBe("コミットする変更がありません");
  });

  it("returns success:true, pushed:false when push fails", () => {
    execSync
      .mockReturnValueOnce("") // git add -A
      .mockReturnValueOnce("M file.js\n"); // git status --porcelain
    execFileSync.mockReturnValueOnce(""); // git commit
    execSync.mockImplementationOnce(() => {
      throw new Error("push rejected");
    }); // git push
    const result = commitAndPush("/repo", "test");
    expect(result.success).toBe(true);
    expect(result.pushed).toBe(false);
    expect(result.message).toContain("プッシュ失敗");
  });

  it("uses execFileSync with argument array for commit (no shell injection)", () => {
    execSync
      .mockReturnValueOnce("") // git add -A
      .mockReturnValueOnce("M file.js\n"); // git status --porcelain
    execFileSync.mockReturnValueOnce(""); // git commit
    execSync.mockReturnValueOnce(""); // git push
    commitAndPush("/repo", 'message with "quotes"');
    expect(execFileSync).toHaveBeenCalledWith(
      "git",
      ["commit", "-m", 'message with "quotes"'],
      expect.objectContaining({ cwd: "/repo" })
    );
  });

  // セキュリティテスト: execFileSync で引数配列渡しなのでインジェクション不可
  it("SECURITY: backticks are passed as literal string via execFileSync", () => {
    execSync
      .mockReturnValueOnce("") // git add -A
      .mockReturnValueOnce("M file.js\n"); // git status --porcelain
    execFileSync.mockReturnValueOnce(""); // git commit
    execSync.mockReturnValueOnce(""); // git push
    commitAndPush("/repo", "test `whoami`");
    expect(execFileSync).toHaveBeenCalledWith(
      "git",
      ["commit", "-m", "test `whoami`"],
      expect.objectContaining({ cwd: "/repo" })
    );
  });

  it("SECURITY: $() is passed as literal string via execFileSync", () => {
    execSync
      .mockReturnValueOnce("") // git add -A
      .mockReturnValueOnce("M file.js\n"); // git status --porcelain
    execFileSync.mockReturnValueOnce(""); // git commit
    execSync.mockReturnValueOnce(""); // git push
    commitAndPush("/repo", "test $(rm -rf /)");
    expect(execFileSync).toHaveBeenCalledWith(
      "git",
      ["commit", "-m", "test $(rm -rf /)"],
      expect.objectContaining({ cwd: "/repo" })
    );
  });
});

describe("getCurrentBranch", () => {
  it("returns branch name", () => {
    execSync.mockReturnValue("main\n");
    expect(getCurrentBranch("/repo")).toBe("main");
  });
});

describe("getRecentLogs", () => {
  it("uses execFileSync with default count 5", () => {
    execFileSync.mockReturnValue("abc1234 initial commit (2 hours ago)\n");
    getRecentLogs("/repo");
    expect(execFileSync).toHaveBeenCalledWith(
      "git",
      expect.arrayContaining(["-5"]),
      expect.objectContaining({ cwd: "/repo" })
    );
  });

  it("passes custom count via argument array", () => {
    execFileSync.mockReturnValue("");
    getRecentLogs("/repo", 10);
    expect(execFileSync).toHaveBeenCalledWith(
      "git",
      expect.arrayContaining(["-10"]),
      expect.any(Object)
    );
  });

  it("clamps count to valid range", () => {
    execFileSync.mockReturnValue("");
    getRecentLogs("/repo", -5);
    expect(execFileSync).toHaveBeenCalledWith(
      "git",
      expect.arrayContaining(["-1"]),
      expect.any(Object)
    );

    execFileSync.mockClear();
    execFileSync.mockReturnValue("");
    getRecentLogs("/repo", 999);
    expect(execFileSync).toHaveBeenCalledWith(
      "git",
      expect.arrayContaining(["-100"]),
      expect.any(Object)
    );
  });
});

describe("discardChanges", () => {
  it("calls git checkout and git clean", () => {
    execSync.mockReturnValue("");
    const result = discardChanges("/repo");
    expect(result).toBe("変更を取り消しました");
    expect(execSync).toHaveBeenCalledTimes(2);
    expect(execSync.mock.calls[0][0]).toBe("git checkout -- .");
    expect(execSync.mock.calls[1][0]).toBe("git clean -fd");
  });
});
