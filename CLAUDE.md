# Discord Claude Dev

## ランタイム

- **Bun** をランタイムとして使用（TypeScript をネイティブ実行）
- ビルドステップ不要。`bun launcher.js` または `bun index.ts` で直接実行

## 保護ファイル（変更禁止）

以下のファイルは絶対に変更しないでください：

- `launcher.js` — プロセス管理スクリプト。変更するとBotの自動再起動が壊れる可能性があります
- `index.js` — launcher.js 互換性シム。launcher.js が `index.js` をハードコードしているため必要
- `.env` — シークレット情報（トークン等）が含まれています
