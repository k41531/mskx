import { execSync } from "child_process";
import { createSdkMcpServer, tool, query } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod/v4";
import { COMMIT, BOT_ROOT } from "../config.ts";
import { isSelfReferential } from "../self/detector.ts";
import { verify } from "../self/safety.ts";
import { recordModification, getRecentModifications } from "../self/history.ts";
import type { QuestionChannel } from "../types.ts";

/**
 * Discord 用 MCP ツール (ask_user) を作成
 */
export function createDiscordMcpTools(questionChannel: QuestionChannel) {
  return createSdkMcpServer({
    name: "discord",
    tools: [
      tool(
        "ask_user",
        "Discordのユーザーに質問を送信し、回答を待つ。追加情報や確認が必要な場合に使用。",
        { question: z.string().describe("ユーザーへの質問内容") },
        async ({ question }: { question: string }) => {
          try {
            const answer = await questionChannel.askQuestion(question);
            return { content: [{ type: "text" as const, text: answer }] };
          } catch (err) {
            return {
              content: [{ type: "text" as const, text: `質問の送信に失敗: ${(err as Error).message}` }],
              isError: true,
            };
          }
        }
      ),
    ],
  });
}

/**
 * 自己改善用 MCP ツールを作成（Bot自身のコードで作業する場合のみ追加）
 */
export function createSelfImprovementMcpTools(taskPrompt: string) {
  return createSdkMcpServer({
    name: "self",
    tools: [
      tool(
        "verify",
        "Botのテスト(bun run test)と型チェック(tsc --noEmit)を実行し、結果を返す。コード変更後に使用してください。",
        {},
        async () => {
          try {
            const result = await verify(BOT_ROOT);
            const lines = [
              `テスト: ${result.testOutput ? "実行済み" : "スキップ"}`,
              `型チェック: ${result.typecheckOutput ? "実行済み" : "スキップ"}`,
              `結果: ${result.passed ? "✅ 全チェック通過" : "❌ 失敗"}`,
            ];
            if (result.errors.length > 0) {
              lines.push("", "エラー:", ...result.errors);
            }
            return { content: [{ type: "text" as const, text: lines.join("\n") }] };
          } catch (err) {
            return {
              content: [{ type: "text" as const, text: `検証失敗: ${(err as Error).message}` }],
              isError: true,
            };
          }
        }
      ),
      tool(
        "safe_restart",
        "テスト・型チェックを実行し、すべて通過した場合のみBotを再起動する。失敗時は再起動しない。",
        {},
        async () => {
          try {
            const result = await verify(BOT_ROOT);
            if (!result.passed) {
              const lines = [
                "❌ 検証失敗 — 再起動を中止しました",
                "",
                ...result.errors,
              ];
              return { content: [{ type: "text" as const, text: lines.join("\n") }] };
            }
            // 検証通過 → 履歴記録 → 再起動
            try {
              const statusOutput = execSync("git status --porcelain", {
                cwd: BOT_ROOT,
                encoding: "utf-8",
                timeout: 5000,
              }).trim();
              const filesChanged = statusOutput
                ? statusOutput.split("\n").map((line) => line.substring(3))
                : [];
              recordModification({
                timestamp: Date.now(),
                prompt: taskPrompt,
                filesChanged,
                verified: true,
              });
            } catch {
              // 履歴記録失敗は再起動を妨げない
            }
            setTimeout(() => {
              process.kill(process.pid, "SIGTERM");
            }, 500);
            return { content: [{ type: "text" as const, text: "✅ 検証通過。Botを再起動します..." }] };
          } catch (err) {
            return {
              content: [{ type: "text" as const, text: `検証エラー: ${(err as Error).message}` }],
              isError: true,
            };
          }
        }
      ),
      tool(
        "history",
        "最近の自己修正履歴を表示する。",
        {},
        async () => {
          const records = getRecentModifications(10);
          if (records.length === 0) {
            return { content: [{ type: "text" as const, text: "自己修正の履歴はありません" }] };
          }
          const lines = records.map((r) => {
            const date = new Date(r.timestamp).toISOString();
            const status = r.verified ? "✅" : "❌";
            return `${date} ${status} ${r.prompt.substring(0, 60)}`;
          });
          return { content: [{ type: "text" as const, text: lines.join("\n") }] };
        }
      ),
    ],
  });
}

/**
 * cwd に応じた MCP サーバー群を構築
 */
export function buildMcpServers(cwd: string, questionChannel?: QuestionChannel, taskPrompt?: string): Record<string, unknown> | undefined {
  const servers: Record<string, unknown> = {};

  if (questionChannel) {
    servers.discord = createDiscordMcpTools(questionChannel);
  }

  if (isSelfReferential(cwd)) {
    servers.self = createSelfImprovementMcpTools(taskPrompt || "");
  }

  return Object.keys(servers).length > 0 ? servers : undefined;
}

// ============================================================
// コミットメッセージ生成（git-manager.ts から移動）
// ============================================================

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

function detectCommitTypeFromStat(diffStat: string): string {
  const lower = diffStat.toLowerCase();
  if (/test/.test(lower)) return "test";
  if (/readme|\.md/.test(lower)) return "docs";
  if (/\.css|\.scss|\.less/.test(lower)) return "style";
  return "feat";
}

function buildSubjectFromStat(diffStat: string): string {
  const lines = diffStat.trim().split("\n");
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
