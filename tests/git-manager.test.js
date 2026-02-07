import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("child_process", () => ({
  execSync: vi.fn(),
}));

import { execSync } from "child_process";
import {
  isGitRepo,
  getStatus,
  getDiff,
  getDiffStat,
  commitAndPush,
  getCurrentBranch,
  getRecentLogs,
  discardChanges,
} from "../git-manager.js";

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
      .mockReturnValueOnce("") // git commit
      .mockReturnValueOnce("pushed\n"); // git push
    const result = commitAndPush("/repo", "test commit");
    expect(result.success).toBe(true);
    expect(result.message).toContain("コミット & プッシュ完了");
  });

  it("returns success:false when no changes to commit", () => {
    execSync
      .mockReturnValueOnce("") // git add -A
      .mockReturnValueOnce(""); // git status --porcelain (empty)
    const result = commitAndPush("/repo", "test");
    expect(result.success).toBe(false);
    expect(result.message).toBe("コミットする変更がありません");
  });

  it("returns success:true even when push fails (current behavior)", () => {
    execSync
      .mockReturnValueOnce("") // git add -A
      .mockReturnValueOnce("M file.js\n") // git status --porcelain
      .mockReturnValueOnce("") // git commit
      .mockImplementationOnce(() => {
        throw new Error("push rejected");
      }); // git push
    const result = commitAndPush("/repo", "test");
    expect(result.success).toBe(true);
    expect(result.message).toContain("プッシュ失敗");
  });

  it("escapes double quotes in commit message", () => {
    execSync
      .mockReturnValueOnce("") // git add -A
      .mockReturnValueOnce("M file.js\n") // git status --porcelain
      .mockReturnValueOnce("") // git commit
      .mockReturnValueOnce(""); // git push
    commitAndPush("/repo", 'message with "quotes"');
    // 3rd call is the commit command
    const commitCall = execSync.mock.calls[2][0];
    expect(commitCall).toContain('\\"quotes\\"');
  });

  // セキュリティテスト: 現行動作を記録（Commit 5 で修正予定）
  it("SECURITY: backticks pass through current sanitization", () => {
    execSync
      .mockReturnValueOnce("") // git add -A
      .mockReturnValueOnce("M file.js\n") // git status --porcelain
      .mockReturnValueOnce("") // git commit
      .mockReturnValueOnce(""); // git push
    commitAndPush("/repo", "test `whoami`");
    const commitCall = execSync.mock.calls[2][0];
    // Current behavior: backticks are NOT escaped (vulnerability)
    expect(commitCall).toContain("`whoami`");
  });

  it("SECURITY: $() passes through current sanitization", () => {
    execSync
      .mockReturnValueOnce("") // git add -A
      .mockReturnValueOnce("M file.js\n") // git status --porcelain
      .mockReturnValueOnce("") // git commit
      .mockReturnValueOnce(""); // git push
    commitAndPush("/repo", "test $(rm -rf /)");
    const commitCall = execSync.mock.calls[2][0];
    // Current behavior: $() is NOT escaped (vulnerability)
    expect(commitCall).toContain("$(rm -rf /)");
  });
});

describe("getCurrentBranch", () => {
  it("returns branch name", () => {
    execSync.mockReturnValue("main\n");
    expect(getCurrentBranch("/repo")).toBe("main");
  });
});

describe("getRecentLogs", () => {
  it("passes default count 5", () => {
    execSync.mockReturnValue("abc1234 initial commit (2 hours ago)\n");
    getRecentLogs("/repo");
    const cmd = execSync.mock.calls[0][0];
    expect(cmd).toContain("-5");
  });

  it("passes custom count", () => {
    execSync.mockReturnValue("");
    getRecentLogs("/repo", 10);
    const cmd = execSync.mock.calls[0][0];
    expect(cmd).toContain("-10");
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
