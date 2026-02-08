import { describe, it, expect, vi, beforeEach } from "vitest";
import createLogger from "../../utils/logger.ts";

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("createLogger", () => {
  it("outputs valid JSON to stdout for info level", () => {
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const log = createLogger("test-module");
    log.info("hello");
    expect(write).toHaveBeenCalledTimes(1);
    const output = JSON.parse((write.mock.calls[0][0] as string).trim());
    expect(output.level).toBe("info");
    expect(output.module).toBe("test-module");
    expect(output.msg).toBe("hello");
    expect(output.ts).toBeDefined();
  });

  it("outputs to stderr for error level", () => {
    const stdoutWrite = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const stderrWrite = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const log = createLogger("test");
    log.error("bad thing");
    expect(stderrWrite).toHaveBeenCalledTimes(1);
    expect(stdoutWrite).not.toHaveBeenCalled();
    const output = JSON.parse((stderrWrite.mock.calls[0][0] as string).trim());
    expect(output.level).toBe("error");
  });

  it("includes extra data fields", () => {
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const log = createLogger("test");
    log.info("started", { cwd: "/project", prompt: "hello" });
    const output = JSON.parse((write.mock.calls[0][0] as string).trim());
    expect(output.cwd).toBe("/project");
    expect(output.prompt).toBe("hello");
  });

  it("supports all log levels", () => {
    const stdoutWrite = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const stderrWrite = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const log = createLogger("test");

    log.debug("d");
    log.info("i");
    log.warn("w");
    log.error("e");

    // debug, info, warn go to stdout (3 calls)
    expect(stdoutWrite).toHaveBeenCalledTimes(3);
    // error goes to stderr (1 call)
    expect(stderrWrite).toHaveBeenCalledTimes(1);
  });
});
