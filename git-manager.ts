import { execSync, execFileSync } from "child_process";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { COMMIT } from "./config.ts";
import type { FileStatus, CommitResult } from "./types.ts";

/**
 * Git操作をまとめたユーティリティ
 */

const EXEC_OPTIONS = { encoding: "utf-8" as const, timeout: 30000 };

function exec(cmd: string, cwd: string): string {
  return execSync(cmd, { ...EXEC_OPTIONS, cwd }).trim();
}

function execArgs(cmd: string, args: string[], cwd: string): string {
  return execFileSync(cmd, args, { ...EXEC_OPTIONS, cwd }).trim();
}

/**
 * 指定ディレクトリがgitリポジトリかどうかを判定
 */
export function isGitRepo(cwd: string): boolean {
  try {
    exec("git rev-parse --is-inside-work-tree", cwd);
    return true;
  } catch {
    return false;
  }
}

/**
 * 変更されたファイルの一覧を取得
 */
export function getStatus(cwd: string): FileStatus[] {
  const status = exec("git status --porcelain", cwd);
  if (!status) return [];

  return status.split("\n").map((line) => ({
    status: line.substring(0, 2).trim(),
    file: line.substring(3),
  }));
}

/**
 * 変更のdiffを取得（表示用）
 */
export function getDiff(cwd: string): string {
  // staged + unstaged の両方
  const diff = exec("git diff HEAD", cwd);
  if (!diff) {
    // 新規ファイルの場合
    const untracked = exec(
      "git ls-files --others --exclude-standard",
      cwd
    );
    if (untracked) {
      return `新規ファイル:\n${untracked}`;
    }
  }
  return diff || "変更なし";
}

/**
 * diffの統計情報を取得（短縮表示用）
 */
export function getDiffStat(cwd: string): string {
  try {
    const stat = exec("git diff HEAD --stat", cwd);
    const untracked = exec(
      "git ls-files --others --exclude-standard",
      cwd
    );

    let result = stat || "";
    if (untracked) {
      const files = untracked.split("\n");
      result += `\n新規ファイル (${files.length}件):\n${files.map((f) => `  + ${f}`).join("\n")}`;
    }
    return result || "変更なし";
  } catch {
    return "差分の取得に失敗";
  }
}

/**
 * 変更をコミット & プッシュ
 */
export function commitAndPush(cwd: string, message: string): CommitResult {
  exec("git add -A", cwd);

  // 変更があるか確認
  const status = exec("git status --porcelain", cwd);
  if (!status) {
    return { success: false, pushed: false, message: "コミットする変更がありません" };
  }

  // execFileSync で引数配列渡し（シェルインジェクション防止）
  execArgs("git", ["commit", "-m", message], cwd);

  try {
    const pushResult = exec("git push", cwd);
    return { success: true, pushed: true, message: `コミット & プッシュ完了\n${pushResult}` };
  } catch (e) {
    return {
      success: true,
      pushed: false,
      message: `コミット完了（プッシュ失敗: ${(e as Error).message}）`,
    };
  }
}

/**
 * 現在のブランチ名を取得
 */
export function getCurrentBranch(cwd: string): string {
  return exec("git rev-parse --abbrev-ref HEAD", cwd);
}

/**
 * 直近のコミットログを取得
 */
export function getRecentLogs(cwd: string, count = 5): string {
  const safeCount = Math.max(1, Math.min(100, Math.floor(Number(count))));
  return execArgs(
    "git",
    ["log", "--oneline", `-${safeCount}`, "--format=%h %s (%cr)"],
    cwd
  );
}

/**
 * diffとdiffStat情報からClaude Haikuでコミットメッセージを生成する
 * エラー時はdiffStatベースのフォールバックを使用
 */
export async function generateCommitMessage(diff: string, diffStat: string): Promise<string> {
  try {
    // diff が大きすぎる場合は切り詰め
    const truncatedDiff = diff.length > COMMIT.MAX_DIFF_LENGTH
      ? diff.substring(0, COMMIT.MAX_DIFF_LENGTH) + "\n... (truncated)"
      : diff;

    const result = query({
      prompt: `以下のgit diffからConventional Commits形式のコミットメッセージを1つだけ生成してください。

## ルール
- 形式: \`type: 簡潔な説明\`（1行目）
- type: feat, fix, refactor, test, docs, style, chore, perf から選択
- 説明は日本語で、72文字以内
- 1行目のみ出力（bodyは不要）
- コードブロックやマークダウン記法は使わない

## diff stat
${diffStat}

## diff
${truncatedDiff}`,
      options: {
        model: "claude-haiku-4-5-20251001",
        maxTurns: 1,
        systemPrompt: "あなたはgit commitメッセージ生成専用のアシスタントです。Conventional Commits形式のコミットメッセージを1行だけ出力してください。余計な説明は不要です。",
      },
    });

    // タイムアウト付きで結果を待つ
    let output = "";
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("timeout")), COMMIT.GENERATE_TIMEOUT_MS)
    );

    await Promise.race([
      (async () => {
        for await (const message of result as AsyncIterable<Record<string, unknown>>) {
          if (message.type === "result" && message.subtype === "success") {
            output = (message.result as string) || "";
          }
        }
      })(),
      timeout,
    ]);

    // 出力をクリーンアップ（コードブロック除去、先頭行のみ）
    const cleaned = output
      .replace(/```[^\n]*\n?/g, "")
      .trim()
      .split("\n")[0]
      .trim();

    if (cleaned && /^\w+(\(.+\))?:\s/.test(cleaned)) {
      return cleaned;
    }

    // Conventional Commits 形式でなければフォールバック
    return generateCommitMessageFallback(diffStat);
  } catch {
    return generateCommitMessageFallback(diffStat);
  }
}

/**
 * diffStatからフォールバックのコミットメッセージを生成する
 */
function generateCommitMessageFallback(diffStat: string): string {
  const type = detectCommitTypeFromStat(diffStat);
  const subject = buildSubjectFromStat(diffStat);
  return `${type}: ${subject}`;
}

/**
 * diffStatの内容からConventional Commit typeを推定
 */
function detectCommitTypeFromStat(diffStat: string): string {
  const lower = diffStat.toLowerCase();

  if (/test/.test(lower)) return "test";
  if (/readme|\.md/.test(lower)) return "docs";
  if (/\.css|\.scss|\.less/.test(lower)) return "style";

  return "feat";
}

/**
 * diffStatからコミットのサブジェクトを生成する
 */
function buildSubjectFromStat(diffStat: string): string {
  // diffStat の最終行（サマリー行）を取得: "3 files changed, 10 insertions(+), 2 deletions(-)"
  const lines = diffStat.trim().split("\n");

  // 変更ファイル名を抽出
  const fileNames = lines
    .filter((line) => /\|/.test(line))
    .map((line) => line.split("|")[0].trim())
    .filter(Boolean);

  if (fileNames.length > 0) {
    const display = fileNames.length <= 3
      ? fileNames.join(", ")
      : `${fileNames.slice(0, 2).join(", ")} 他${fileNames.length - 2}件`;
    return `update ${display}`;
  }

  return "update via Discord Claude Dev";
}

/**
 * 変更を取り消し（最後のコミットまで戻す）
 */
export function discardChanges(cwd: string): string {
  exec("git checkout -- .", cwd);
  exec("git clean -fd", cwd);
  return "変更を取り消しました";
}
