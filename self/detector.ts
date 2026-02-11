import path from "path";
import { BOT_ROOT } from "../config.ts";

/**
 * タスクがBot自身のコードベースを対象としているかを判定
 */
export function isSelfReferential(projectPath: string): boolean {
  try {
    return path.resolve(projectPath) === path.resolve(BOT_ROOT);
  } catch {
    return false;
  }
}

/**
 * 自己修正時にシステムプロンプトに追加する指示を生成
 */
export function getSelfImprovementPrompt(): string {
  return [
    "IMPORTANT: あなたは今、自分自身を呼び出しているDiscord Botのソースコードで作業しています。",
    "",
    "以下のファイルは絶対に変更しないでください:",
    "- launcher.js（プロセス管理）",
    "- index.js（launcher.js互換シム）",
    "- .env（シークレット情報）",
    "",
    "コード変更後は mcp__self__verify ツールでテスト・型チェックを実行してください。",
    "再起動が必要な場合は mcp__self__safe_restart を使用してください（検証に通過した場合のみ再起動します）。",
    "Botの動作ログは data/logs/bot-YYYY-MM-DD.log で確認できます。",
  ].join("\n");
}
