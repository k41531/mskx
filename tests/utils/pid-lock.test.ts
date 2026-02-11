import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("fs", () => ({
  default: {
    existsSync: vi.fn(),
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
    unlinkSync: vi.fn(),
  },
}));

import _fs from "fs";
import { acquireLock, releaseLock } from "../../utils/pid-lock.ts";

const fs = vi.mocked(_fs);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("acquireLock", () => {
  it("creates lock file with current PID when no lock exists", () => {
    fs.existsSync.mockReturnValue(false);

    acquireLock("/tmp/test.pid");

    expect(fs.writeFileSync).toHaveBeenCalledWith(
      "/tmp/test.pid",
      String(process.pid),
      "utf-8"
    );
  });

  it("overwrites stale lock from dead process", () => {
    fs.existsSync.mockReturnValue(true);
    fs.readFileSync.mockReturnValue("99999");

    // process.kill(99999, 0) が ESRCH でスローする想定
    // 実際のテストでは PID 99999 が存在しない前提
    const killSpy = vi.spyOn(process, "kill").mockImplementation(((pid: number, sig?: number | string) => {
      if (sig === 0) {
        const err = new Error("no such process") as NodeJS.ErrnoException;
        err.code = "ESRCH";
        throw err;
      }
      return true;
    }) as typeof process.kill);

    acquireLock("/tmp/test.pid");

    expect(fs.writeFileSync).toHaveBeenCalledWith(
      "/tmp/test.pid",
      String(process.pid),
      "utf-8"
    );

    killSpy.mockRestore();
  });

  it("exits with code 1 when live process holds lock", () => {
    fs.existsSync.mockReturnValue(true);
    fs.readFileSync.mockReturnValue(String(process.pid));

    const exitSpy = vi.spyOn(process, "exit").mockImplementation((() => {
      throw new Error("process.exit called");
    }) as () => never);

    expect(() => acquireLock("/tmp/test.pid")).toThrow("process.exit called");
    expect(exitSpy).toHaveBeenCalledWith(1);

    exitSpy.mockRestore();
  });

  it("treats EPERM as alive (process exists but no permission)", () => {
    fs.existsSync.mockReturnValue(true);
    fs.readFileSync.mockReturnValue("1");

    const killSpy = vi.spyOn(process, "kill").mockImplementation(((pid: number, sig?: number | string) => {
      if (sig === 0) {
        const err = new Error("operation not permitted") as NodeJS.ErrnoException;
        err.code = "EPERM";
        throw err;
      }
      return true;
    }) as typeof process.kill);
    const exitSpy = vi.spyOn(process, "exit").mockImplementation((() => {
      throw new Error("process.exit called");
    }) as () => never);

    expect(() => acquireLock("/tmp/test.pid")).toThrow("process.exit called");
    expect(exitSpy).toHaveBeenCalledWith(1);

    killSpy.mockRestore();
    exitSpy.mockRestore();
  });

  it("handles corrupt lock file (non-numeric PID)", () => {
    fs.existsSync.mockReturnValue(true);
    fs.readFileSync.mockReturnValue("not-a-number");

    acquireLock("/tmp/test.pid");

    // NaN PID は生存チェックをスキップし、上書きする
    expect(fs.writeFileSync).toHaveBeenCalledWith(
      "/tmp/test.pid",
      String(process.pid),
      "utf-8"
    );
  });
});

describe("releaseLock", () => {
  it("removes lock file if PID matches", () => {
    fs.existsSync.mockReturnValue(true);
    fs.readFileSync.mockReturnValue(String(process.pid));

    releaseLock("/tmp/test.pid");

    expect(fs.unlinkSync).toHaveBeenCalledWith("/tmp/test.pid");
  });

  it("does NOT remove lock file if PID does not match", () => {
    fs.existsSync.mockReturnValue(true);
    fs.readFileSync.mockReturnValue("12345");

    releaseLock("/tmp/test.pid");

    expect(fs.unlinkSync).not.toHaveBeenCalled();
  });

  it("does nothing if lock file does not exist", () => {
    fs.existsSync.mockReturnValue(false);

    releaseLock("/tmp/test.pid");

    expect(fs.unlinkSync).not.toHaveBeenCalled();
  });

  it("swallows errors gracefully", () => {
    fs.existsSync.mockReturnValue(true);
    fs.readFileSync.mockImplementation(() => {
      throw new Error("EACCES");
    });

    expect(() => releaseLock("/tmp/test.pid")).not.toThrow();
  });
});
