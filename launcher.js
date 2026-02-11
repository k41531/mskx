// launcher.js — 安定したプロセス管理。Claudeによる変更禁止。
import { fork, execSync } from "child_process";
import { watch } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { acquireLock, releaseLock } from "./utils/pid-lock.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const BOT_ENTRY = resolve(__dirname, "index.js");
const WATCH_DIR = __dirname;

// 設定
const DEBOUNCE_MS = 2000;
const GRACEFUL_TIMEOUT_MS = 10_000;
const CRASH_RESTART_DELAY_MS = 5000;
const MAX_CRASH_RESTARTS = 5;
const CRASH_WINDOW_MS = 60_000;

// PID ロックファイル
const LOCK_PATH = resolve(__dirname, ".launcher.pid");

// 監視除外
const IGNORE = new Set(["launcher.js", "node_modules", "projects.json"]);

// 状態
let child = null;
let restarting = false;
let debounceTimer = null;
let crashTimestamps = [];

// ============================================================
// ファイル監視
// ============================================================

const watcher = watch(WATCH_DIR, { recursive: false }, (_eventType, filename) => {
  if (!filename) return;
  if (IGNORE.has(filename)) return;
  if (!filename.endsWith(".js")) return;

  console.log(`[launcher] ファイル変更検知: ${filename}`);
  scheduleRestart();
});

function scheduleRestart() {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    restartChild("ファイル変更を検知");
  }, DEBOUNCE_MS);
}

// ============================================================
// 構文チェック
// ============================================================

function validateSyntax() {
  try {
    execSync(`node --check "${BOT_ENTRY}"`, { cwd: WATCH_DIR, timeout: 5000 });
    return true;
  } catch (e) {
    console.error(`[launcher] 構文エラー検出 — 再起動をスキップします`);
    console.error(e.stderr?.toString() || e.message);
    return false;
  }
}

// ============================================================
// 子プロセス管理
// ============================================================

function spawnChild() {
  console.log(`[launcher] Bot を起動中...`);
  child = fork(BOT_ENTRY, [], {
    stdio: ["inherit", "inherit", "inherit", "ipc"],
    cwd: WATCH_DIR,
    env: process.env,
  });

  child.on("message", (msg) => {
    if (msg?.type === "ready") {
      console.log("[launcher] Bot 起動完了");
    }
  });

  child.on("exit", (code, signal) => {
    console.log(`[launcher] Bot 終了: code=${code}, signal=${signal}`);
    child = null;

    if (!restarting) {
      handleCrash();
    }
  });
}

async function restartChild(reason) {
  if (restarting) return;

  // 構文チェック
  if (!validateSyntax()) return;

  restarting = true;
  console.log(`[launcher] 再起動: ${reason}`);

  if (child) {
    // グレースフルシャットダウン要求
    try {
      child.send({ type: "shutdown" });
    } catch (_) {
      // IPC切断済みの場合は無視
    }
    child.kill("SIGTERM");

    // 終了待機（タイムアウト付き）
    await Promise.race([
      new Promise((r) => {
        if (child) child.on("exit", r);
        else r();
      }),
      new Promise((r) =>
        setTimeout(() => {
          if (child) {
            console.log("[launcher] 強制終了 (SIGKILL)");
            child.kill("SIGKILL");
          }
          r();
        }, GRACEFUL_TIMEOUT_MS)
      ),
    ]);
  }

  restarting = false;
  spawnChild();
}

function handleCrash() {
  const now = Date.now();
  crashTimestamps = crashTimestamps.filter((t) => now - t < CRASH_WINDOW_MS);
  crashTimestamps.push(now);

  if (crashTimestamps.length >= MAX_CRASH_RESTARTS) {
    console.error(
      `[launcher] クラッシュが多すぎます (${MAX_CRASH_RESTARTS}回/${CRASH_WINDOW_MS / 1000}秒)。停止します。`
    );
    watcher.close();
    process.exit(1);
  }

  console.log(
    `[launcher] クラッシュ検知。${CRASH_RESTART_DELAY_MS / 1000}秒後に再起動...`
  );
  setTimeout(() => spawnChild(), CRASH_RESTART_DELAY_MS);
}

// ============================================================
// 起動 & シグナルハンドリング
// ============================================================

acquireLock(LOCK_PATH);
spawnChild();

function shutdown(signal) {
  console.log(`[launcher] ${signal} 受信、終了します`);
  watcher.close();
  if (debounceTimer) clearTimeout(debounceTimer);
  releaseLock(LOCK_PATH);
  if (child) {
    child.kill("SIGTERM");
    setTimeout(() => process.exit(0), GRACEFUL_TIMEOUT_MS);
  } else {
    process.exit(0);
  }
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("exit", () => releaseLock(LOCK_PATH));
