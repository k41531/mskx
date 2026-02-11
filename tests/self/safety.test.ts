import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("child_process", () => ({
  execSync: vi.fn(),
}));

vi.mock("../../config.ts", () => ({
  SELF: {
    VERIFY_TIMEOUT_MS: 60_000,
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

import { execSync as _execSync } from "child_process";
import { verify, createSnapshot, rollback } from "../../self/safety.ts";

const execSync = vi.mocked(_execSync);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("verify", () => {
  it("returns passed: true when both tests and typecheck pass", async () => {
    execSync.mockReturnValue("all good" as any);

    const result = await verify("/project");

    expect(result.passed).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.testOutput).toBe("all good");
    expect(result.typecheckOutput).toBe("all good");
  });

  it("returns passed: false when tests fail", async () => {
    const testError = Object.assign(new Error("test failed"), {
      stdout: "FAIL src/index.test.ts",
      stderr: "",
    });
    execSync
      .mockImplementationOnce(() => { throw testError; })
      .mockReturnValueOnce("typecheck ok" as any);

    const result = await verify("/project");

    expect(result.passed).toBe(false);
    expect(result.errors.some((e) => e.includes("テスト失敗"))).toBe(true);
    expect(result.typecheckOutput).toBe("typecheck ok");
  });

  it("returns passed: false when typecheck fails", async () => {
    const typecheckError = Object.assign(new Error("tsc error"), {
      stdout: "error TS2345: ...",
      stderr: "",
    });
    execSync
      .mockReturnValueOnce("tests ok" as any)
      .mockImplementationOnce(() => { throw typecheckError; });

    const result = await verify("/project");

    expect(result.passed).toBe(false);
    expect(result.errors.some((e) => e.includes("型チェック失敗"))).toBe(true);
    expect(result.testOutput).toBe("tests ok");
  });

  it("returns errors containing both when both fail", async () => {
    const testError = Object.assign(new Error("test err"), {
      stdout: "test output",
      stderr: "",
    });
    const typecheckError = Object.assign(new Error("tsc err"), {
      stdout: "tsc output",
      stderr: "",
    });
    execSync
      .mockImplementationOnce(() => { throw testError; })
      .mockImplementationOnce(() => { throw typecheckError; });

    const result = await verify("/project");

    expect(result.passed).toBe(false);
    expect(result.errors.some((e) => e.includes("テスト失敗"))).toBe(true);
    expect(result.errors.some((e) => e.includes("型チェック失敗"))).toBe(true);
  });

  it("uses correct cwd and timeout for test execution", async () => {
    execSync.mockReturnValue("ok" as any);

    await verify("/my/project");

    expect(execSync).toHaveBeenCalledWith("bun run test", {
      cwd: "/my/project",
      encoding: "utf-8",
      timeout: 60_000,
      stdio: ["pipe", "pipe", "pipe"],
    });
  });

  it("uses correct cwd and timeout for typecheck execution", async () => {
    execSync.mockReturnValue("ok" as any);

    await verify("/my/project");

    expect(execSync).toHaveBeenCalledWith("npx tsc --noEmit", {
      cwd: "/my/project",
      encoding: "utf-8",
      timeout: 60_000,
      stdio: ["pipe", "pipe", "pipe"],
    });
  });

  it("uses stderr when stdout is empty on error", async () => {
    const err = Object.assign(new Error("cmd failed"), {
      stdout: "",
      stderr: "stderr output here",
    });
    execSync
      .mockImplementationOnce(() => { throw err; })
      .mockReturnValueOnce("ok" as any);

    const result = await verify("/project");

    expect(result.errors.some((e) => e.includes("stderr output here"))).toBe(true);
  });

  it("uses error message when both stdout and stderr are empty", async () => {
    const err = Object.assign(new Error("unexpected failure"), {
      stdout: "",
      stderr: "",
    });
    execSync
      .mockImplementationOnce(() => { throw err; })
      .mockReturnValueOnce("ok" as any);

    const result = await verify("/project");

    expect(result.errors.some((e) => e.includes("unexpected failure"))).toBe(true);
  });
});

describe("createSnapshot", () => {
  it("calls git stash push and returns result", () => {
    execSync.mockReturnValue("Saved working directory" as any);

    const result = createSnapshot("/project");

    expect(result).toBe("Saved working directory");
    expect(execSync).toHaveBeenCalledWith(
      "git stash push -m 'self-improvement-snapshot'",
      {
        cwd: "/project",
        encoding: "utf-8",
        timeout: 10_000,
      }
    );
  });

  it("trims whitespace from result", () => {
    execSync.mockReturnValue("  Saved working directory  \n" as any);

    const result = createSnapshot("/project");

    expect(result).toBe("Saved working directory");
  });

  it("throws on failure", () => {
    execSync.mockImplementation(() => {
      throw new Error("git stash failed");
    });

    expect(() => createSnapshot("/project")).toThrow("git stash failed");
  });
});

describe("rollback", () => {
  it("calls git stash pop", () => {
    execSync.mockReturnValue("" as any);

    rollback("/project");

    expect(execSync).toHaveBeenCalledWith("git stash pop", {
      cwd: "/project",
      encoding: "utf-8",
      timeout: 10_000,
    });
  });

  it("throws on failure", () => {
    execSync.mockImplementation(() => {
      throw new Error("git stash pop failed");
    });

    expect(() => rollback("/project")).toThrow("git stash pop failed");
  });
});
