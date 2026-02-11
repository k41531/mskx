import { execSync, execFileSync } from "child_process";
import type { FileStatus, CommitResult } from "./types.ts";

/**
 * 純粋なGit操作ユーティリティ（SDK import なし）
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
 * ユーザーのプロンプトとdiff情報からコミットメッセージを生成する
 *
 * @param {string} prompt - ユーザーが送った指示
 * @param {string} diffStat - git diff --stat の出力
 * @returns {string} コミットメッセージ
 */
export function generateCommitMessage(prompt, diffStat) {
  // プロンプトの先頭行を取得し、余計な空白を除去
  const firstLine = prompt.split("\n")[0].trim();

  // コミットの種類を推定
  const type = detectCommitType(firstLine);

  // サブジェクト: プロンプトから簡潔に生成（72文字以内）
  const subject = buildSubject(firstLine, 72 - type.length - 2); // "type: " の分を引く

  // ボディ: diffStatを付与
  const body = diffStat ? `\n\n${diffStat.substring(0, 500)}` : "";

  return `${type}: ${subject}${body}`;
}

/**
 * プロンプト内容からConventional Commit typeを推定
 */
function detectCommitType(text) {
  const lower = text.toLowerCase();

  // 修正系
  if (/(fix|修正|バグ|bug|直し|直す|壊れ|broken|error|エラー)/.test(lower)) return "fix";

  // リファクタリング系
  if (/(refactor|リファクタ|整理|cleanup|clean up|書き換え|書き直し)/.test(lower)) return "refactor";

  // テスト系
  if (/(test|テスト|spec)/.test(lower)) return "test";

  // ドキュメント系
  if (/(readme|ドキュメント|コメント)/.test(lower)) return "docs";

  // スタイル系
  if (/(style|スタイル|css|デザイン|見た目|レイアウト)/.test(lower)) return "style";

  // 削除系
  if (/(remov|delet|削除|除去|取り除|不要)/.test(lower)) return "chore";

  // パフォーマンス系
  if (/(perf|パフォーマンス|高速|最適化|optimiz)/.test(lower)) return "perf";

  // デフォルト: 機能追加
  return "feat";
}

/**
 * プロンプトの先頭行からコミットのサブジェクトを生成する
 * - 長すぎる場合は切り詰める
 * - 末尾の句読点を除去
 */
function buildSubject(text, maxLength) {
  // 「〜して」「〜を追加」などの命令文をそのまま使う
  let subject = text;

  // 末尾の句読点・記号を除去
  subject = subject.replace(/[。、.!！？?]+$/g, "");

  if (subject.length > maxLength) {
    subject = subject.substring(0, maxLength - 1) + "…";
  }

  return subject || "update via Discord Claude Dev";
}

/**
 * 変更を取り消し（最後のコミットまで戻す）
 */
export function discardChanges(cwd: string): string {
  exec("git checkout -- .", cwd);
  exec("git clean -fd", cwd);
  return "変更を取り消しました";
}
