import { execSync } from "child_process";
import { SELF } from "../config.ts";
import createLogger from "../utils/logger.ts";
import type { SafetyCheckResult } from "../types.ts";

const log = createLogger("self-safety");

/**
 * テスト + 型チェックを実行して結果を返す
 */
export async function verify(projectPath: string): Promise<SafetyCheckResult> {
  const errors: string[] = [];
  let testOutput: string | undefined;
  let typecheckOutput: string | undefined;

  // テスト実行
  try {
    testOutput = execSync("bun run test", {
      cwd: projectPath,
      encoding: "utf-8",
      timeout: SELF.VERIFY_TIMEOUT_MS,
      stdio: ["pipe", "pipe", "pipe"],
    });
    log.info("tests passed");
  } catch (e) {
    const err = e as Error & { stdout?: string; stderr?: string };
    testOutput = err.stdout || err.stderr || err.message;
    errors.push("テスト失敗:", testOutput.substring(0, 2000));
    log.warn("tests failed", { output: testOutput.substring(0, 500) });
  }

  // 型チェック
  try {
    typecheckOutput = execSync("npx tsc --noEmit", {
      cwd: projectPath,
      encoding: "utf-8",
      timeout: SELF.VERIFY_TIMEOUT_MS,
      stdio: ["pipe", "pipe", "pipe"],
    });
    log.info("typecheck passed");
  } catch (e) {
    const err = e as Error & { stdout?: string; stderr?: string };
    typecheckOutput = err.stdout || err.stderr || err.message;
    errors.push("型チェック失敗:", typecheckOutput.substring(0, 2000));
    log.warn("typecheck failed", { output: typecheckOutput.substring(0, 500) });
  }

  return {
    passed: errors.length === 0,
    testOutput,
    typecheckOutput,
    errors,
  };
}

/**
 * git stash でスナップショットを作成
 */
export function createSnapshot(projectPath: string): string {
  try {
    const result = execSync("git stash push -m 'self-improvement-snapshot'", {
      cwd: projectPath,
      encoding: "utf-8",
      timeout: 10_000,
    }).trim();
    log.info("snapshot created", { result });
    return result;
  } catch (e) {
    log.error("failed to create snapshot", { error: (e as Error).message });
    throw e;
  }
}

/**
 * git stash pop でスナップショットを復元
 */
export function rollback(projectPath: string): void {
  try {
    execSync("git stash pop", {
      cwd: projectPath,
      encoding: "utf-8",
      timeout: 10_000,
    });
    log.info("rollback completed");
  } catch (e) {
    log.error("failed to rollback", { error: (e as Error).message });
    throw e;
  }
}
