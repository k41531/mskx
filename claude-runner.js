import { spawn } from "child_process";

const CLAUDE_CLI = process.env.CLAUDE_CLI_PATH || "claude";

// 実行中のプロセスを管理（チャンネルごとに1つ）
const runningProcesses = new Map();

/**
 * Claude Code CLI を実行し、結果を返す
 *
 * @param {string} prompt - 指示内容
 * @param {string} cwd - プロジェクトディレクトリ
 * @param {object} options
 * @param {function} options.onProgress - 途中経過コールバック（任意）
 * @param {number} options.timeout - タイムアウト（ms、デフォルト5分）
 * @returns {Promise<{success: boolean, output: string, error?: string}>}
 */
export async function runClaude(prompt, cwd, options = {}) {
  const { onProgress, timeout = 5 * 60 * 1000, channelId } = options;

  console.log(`[Claude] 実行開始: cwd=${cwd}, prompt="${prompt.substring(0, 80)}..."`);

  return new Promise((resolve, reject) => {
    const args = [
      "-p",
      prompt,
      "--output-format",
      "stream-json",
      "--verbose",
      "--dangerously-skip-permissions",
    ];

    console.log(`[Claude] コマンド: ${CLAUDE_CLI} ${args.join(" ").substring(0, 200)}`);

    const proc = spawn(CLAUDE_CLI, args, {
      cwd,
      env: {
        ...process.env,
        // CI環境として振る舞わせる（対話プロンプトを避ける）
        CI: "true",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });

    // stdinを即座に閉じる（CLIがstdinのEOFを待ってハングするのを防止）
    proc.stdin.end();

    // プロセスを追跡（abort用）
    if (channelId) {
      runningProcesses.set(channelId, proc);
    }

    console.log(`[Claude] プロセス起動 PID=${proc.pid}`);

    let outputChunks = [];
    let errorChunks = [];
    let lastResultText = "";

    // タイムアウト処理
    const timer = setTimeout(() => {
      proc.kill("SIGTERM");
      resolve({
        success: false,
        output: lastResultText || outputChunks.join(""),
        error: "タイムアウト（5分）に達しました",
      });
    }, timeout);

    proc.stdout.on("data", (data) => {
      const text = data.toString();
      outputChunks.push(text);

      // stream-json の各行をパース
      for (const line of text.split("\n").filter(Boolean)) {
        try {
          const event = JSON.parse(line);

          // assistant の発言を収集
          if (event.type === "assistant" && event.message?.content) {
            for (const block of event.message.content) {
              if (block.type === "text") {
                lastResultText += block.text + "\n";
              }
            }
          }

          // 結果イベント
          if (event.type === "result") {
            lastResultText = event.result || lastResultText;
          }

          // 進捗コールバック
          if (onProgress && event.type === "assistant") {
            onProgress(event);
          }
        } catch {
          // JSON以外の行は無視
        }
      }
    });

    proc.stderr.on("data", (data) => {
      const text = data.toString();
      errorChunks.push(text);
      console.log(`[Claude][stderr] ${text.substring(0, 200)}`);
    });

    proc.on("close", (code) => {
      clearTimeout(timer);
      if (channelId) runningProcesses.delete(channelId);
      const output = lastResultText || outputChunks.join("");
      const error = errorChunks.join("");

      console.log(`[Claude] プロセス終了 code=${code}, output=${output.length}文字, error=${error.length}文字`);

      resolve({
        success: code === 0,
        output: output.trim(),
        error: error.trim() || undefined,
      });
    });

    proc.on("error", (err) => {
      clearTimeout(timer);
      if (channelId) runningProcesses.delete(channelId);
      console.error(`[Claude] プロセスエラー: ${err.message}`);
      resolve({
        success: false,
        output: "",
        error: `CLIの起動に失敗: ${err.message}`,
      });
    });
  });
}

/**
 * チャンネルで実行中のプロセスを中断
 */
export function abortProcess(channelId) {
  const proc = runningProcesses.get(channelId);
  if (proc) {
    proc.kill("SIGTERM");
    runningProcesses.delete(channelId);
    return true;
  }
  return false;
}
