import { execSync, execFileSync } from "child_process";

/**
 * Git操作をまとめたユーティリティ
 */

const EXEC_OPTIONS = { encoding: "utf-8", timeout: 30000 };

function exec(cmd, cwd) {
  return execSync(cmd, { ...EXEC_OPTIONS, cwd }).trim();
}

function execArgs(cmd, args, cwd) {
  return execFileSync(cmd, args, { ...EXEC_OPTIONS, cwd }).trim();
}

/**
 * 指定ディレクトリがgitリポジトリかどうかを判定
 */
export function isGitRepo(cwd) {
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
export function getStatus(cwd) {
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
export function getDiff(cwd) {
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
export function getDiffStat(cwd) {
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
export function commitAndPush(cwd, message) {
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
      message: `コミット完了（プッシュ失敗: ${e.message}）`,
    };
  }
}

/**
 * 現在のブランチ名を取得
 */
export function getCurrentBranch(cwd) {
  return exec("git rev-parse --abbrev-ref HEAD", cwd);
}

/**
 * 直近のコミットログを取得
 */
export function getRecentLogs(cwd, count = 5) {
  const safeCount = Math.max(1, Math.min(100, Math.floor(Number(count))));
  return execArgs(
    "git",
    ["log", "--oneline", `-${safeCount}`, "--format=%h %s (%cr)"],
    cwd
  );
}

/**
 * 変更を取り消し（最後のコミットまで戻す）
 */
export function discardChanges(cwd) {
  exec("git checkout -- .", cwd);
  exec("git clean -fd", cwd);
  return "変更を取り消しました";
}
