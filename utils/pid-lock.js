import fs from "fs";

/**
 * PID が生存しているか確認
 */
function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

/**
 * PID ロックを取得する。別のプロセスがロックを保持中なら process.exit(1) で終了。
 *
 * @param {string} lockPath - ロックファイルのパス
 */
export function acquireLock(lockPath) {
  if (fs.existsSync(lockPath)) {
    const existingPid = parseInt(fs.readFileSync(lockPath, "utf-8").trim(), 10);

    if (!isNaN(existingPid) && isProcessAlive(existingPid)) {
      console.error(
        `[pid-lock] Already running (PID ${existingPid}). Exiting.`
      );
      process.exit(1);
    }

    console.warn(
      `[pid-lock] Removing stale lock (PID ${existingPid})`
    );
  }

  fs.writeFileSync(lockPath, String(process.pid), "utf-8");
}

/**
 * PID ロックを解放する。自分の PID の場合のみ削除。
 *
 * @param {string} lockPath - ロックファイルのパス
 */
export function releaseLock(lockPath) {
  try {
    if (!fs.existsSync(lockPath)) return;

    const filePid = parseInt(fs.readFileSync(lockPath, "utf-8").trim(), 10);
    if (filePid === process.pid) {
      fs.unlinkSync(lockPath);
    }
  } catch (_) {
    // シャットダウン中のエラーは無視
  }
}
