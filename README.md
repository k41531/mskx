# Discord Claude Dev

Discord 経由で Claude Code を操作するセルフホスト型の開発支援 Bot。任意のプロジェクトをチャンネルに紐付け、メッセージで開発指示を送ると Claude Agent SDK がコード生成・編集を実行し、結果を返信する。

## 特徴

- **リモート開発** — Discord からテキストで指示を送るだけで Claude Code がコードを生成・編集
- **セッション管理** — チャンネル/スレッド単位で会話コンテキストを維持（30分で自動クリア）
- **対話的な質問応答** — Claude が不明点をユーザーに質問し、回答を待ってから続行
- **ストリーミング表示** — 実行中の出力をリアルタイムでメッセージ編集により表示
- **コミットワークフロー** — 変更検出 → コミットメッセージ自動生成 → 確認ボタン → Push
- **クラッシュ復旧** — 中断されたタスクを再起動後に自動再実行
- **自己改善** — Bot 自身のソースコードを Claude Code で修正可能
- **マルチプロジェクト** — 複数プロジェクトを異なるチャンネルに登録して運用

## 前提条件

- [Bun](https://bun.sh/) v1.0+
- Claude Code が認証済み（`claude login`）、または `ANTHROPIC_API_KEY` を設定
- Git
- Discord Bot トークン

## セットアップ

### 1. Discord Bot の作成

1. [Discord Developer Portal](https://discord.com/developers/applications) で Application を作成
2. Bot タブで以下を有効化:
   - `MESSAGE CONTENT INTENT`（必須）
   - `SERVER MEMBERS INTENT`
3. トークンを取得
4. OAuth2 → URL Generator で招待URLを生成:
   - Scopes: `bot`
   - Permissions: `Send Messages`, `Read Message History`, `Add Reactions`, `Manage Messages`, `Embed Links`, `Create Public Threads`, `Send Messages in Threads`
5. Bot をサーバーに招待

### 2. インストール

```bash
git clone <this-repo>
cd discord-agent
bun install
```

### 3. 環境変数

```bash
cp .env.example .env
```

`.env` を編集:

```env
DISCORD_TOKEN=your_bot_token_here
ALLOWED_USER_IDS=your_discord_user_id    # カンマ区切りで複数指定可
# ANTHROPIC_API_KEY=sk-ant-...           # claude login 済みなら不要
# NOTIFY_CHANNEL_ID=123456789012345678   # 起動・停止通知チャンネル（省略可）
```

Discord ユーザー ID の取得: 設定 → 詳細設定 → 開発者モード ON → 自分のアイコン右クリック → ID をコピー

### 4. 起動

```bash
bun start                # launcher.js 経由（プロセス管理付き）
bun run start:direct     # 直接起動（ランチャーなし）
bun run dev              # 開発モード（ファイル変更で自動リロード）
```

`launcher.js` はファイル監視・構文チェック・クラッシュ復旧・グレースフルシャットダウンを提供する。

<details>
<summary>バックグラウンド起動（pm2 / systemd）</summary>

```bash
# pm2
pm2 start launcher.js --name claude-dev
pm2 save && pm2 startup
```

```ini
# /etc/systemd/system/claude-dev.service
[Unit]
Description=Discord Claude Dev Bot
After=network.target

[Service]
Type=simple
User=your_username
WorkingDirectory=/path/to/discord-agent
ExecStart=/usr/bin/bun launcher.js
Restart=on-failure
RestartSec=10
EnvironmentFile=/path/to/discord-agent/.env

[Install]
WantedBy=multi-user.target
```

</details>

## 使い方

### プロジェクト登録

```
!register my-app /home/user/projects/my-app
```

チャンネルとプロジェクトディレクトリが紐付けられる。以降、そのチャンネルでのメッセージは登録されたプロジェクトに対して実行される。

### 開発指示

メッセージを送信すると Claude Code が実行される:

```
ログインページを作って。メールとパスワードのフォームで、shadcn/ui の Card で囲む。
```

実行結果は Discord に返信される。ファイル変更がある場合はコミット確認ボタンが表示される。

### コマンド一覧

| コマンド | 説明 |
|---------|------|
| `!help` | コマンド一覧を表示 |
| `!register <名前> <パス>` | チャンネルにプロジェクトを登録 |
| `!unregister` | プロジェクト登録を解除 |
| `!projects` | 登録済みプロジェクト一覧 |
| `!status` | git status を表示 |
| `!diff` | 変更差分を表示 |
| `!log` | 直近のコミットログを表示 |
| `!commit <メッセージ>` | 手動でコミット & プッシュ |
| `!discard` | 未コミットの変更を破棄 |
| `!abort` | 実行中のタスクを中断 |
| `!reset` | セッションをリセット（会話履歴クリア） |
| `!session` | セッション情報を表示 |
| `!close` | スレッドを閉じる |
| `!self` | Bot 自身のディレクトリをプロジェクトとして登録 |
| `!restart` | Bot を再起動 |

## アーキテクチャ

```
Discord メッセージ
    ↓
Discord Bot (discord.js)
    ↓
Claude Agent SDK (query API, bypassPermissions)
    ↓
コード生成・編集結果を Discord に返信
    ↓
確認ボタン → Git コミット & プッシュ
```

### ディレクトリ構成

```
discord-agent/
├── launcher.js              # プロセス管理（監視・再起動・クラッシュ復旧）
├── index.js                 # launcher.js 互換シム
├── index.ts                 # エントリーポイント（Discord クライアント初期化）
├── claude-runner.ts         # Claude Agent SDK 呼び出し・セッション管理
├── question-bridge.ts       # Claude ↔ Discord 質問応答ブリッジ（MCP ツール）
├── project-manager.ts       # プロジェクト ⇔ チャンネルのマッピング管理
├── git-manager.ts           # Git 操作ユーティリティ
├── session-store.ts         # セッション永続化（JSON）
├── config.ts                # 設定値（タイムアウト、Discord 制限値等）
├── types.ts                 # 共有型定義
├── handlers/
│   ├── commands.ts          # コマンドルーティング
│   ├── claude-request.ts    # Claude 実行・スレッド管理
│   └── interactions.ts      # ボタン操作（コミット確認等）
├── utils/
│   ├── context.ts           # コンテキスト ID 解決・スレッド命名
│   ├── discord.ts           # メッセージ分割・Embed 生成・ストリーミング
│   ├── permissions.ts       # ユーザー権限チェック
│   ├── logger.ts            # 構造化ログ（JSON、日次ローテーション）
│   └── pid-lock.ts          # PID ロック（重複起動防止）
├── tests/                   # テスト（Vitest）
├── data/
│   ├── sessions.json        # セッション永続化データ（自動生成）
│   └── logs/                # ログファイル（7日間保持）
└── projects.json            # 登録プロジェクトデータ（自動生成）
```

## テスト

```bash
bun run test           # テスト実行
bun run test:watch     # ウォッチモード
bun run typecheck      # 型チェック
```

## セキュリティ

- `ALLOWED_USER_IDS` によるユーザーホワイトリスト（必須）
- Claude が実行可能なツールを制限（git commit/push/rm/sudo 等は禁止）
- Git 操作は `execFileSync` による引数配列で実行（シェルインジェクション防止）
- PID ロックによる重複起動防止
- `.env` は `.gitignore` に含める
