# Discord Claude Dev

育児しながらスマホからDiscordで指示を送り、Claude Codeにコードを書かせるBot。

## アーキテクチャ

```
[スマホ] Discordでメッセージ送信
    ↓
[自宅マシン] Discord Bot が受信
    ↓
[自宅マシン] Claude Agent SDK でコード生成・編集
    ↓
実行結果をDiscordに返信
    ↓
確認ボタン → コミット & プッシュ → 自動デプロイ
```

### ファイル構成

```
discord-claude-dev/
├── launcher.js          # プロセス管理（ファイル監視・自動再起動・クラッシュ復旧）
├── index.js             # Discord Bot 本体（コマンド処理・ボタン操作）
├── claude-runner.js     # Claude Agent SDK 呼び出し・セッション管理
├── git-manager.js       # Git操作ユーティリティ
├── project-manager.js   # プロジェクト⇔チャンネルのマッピング管理
├── projects.json        # 登録済みプロジェクトデータ（自動生成）
├── package.json
├── .env                 # 環境変数（秘密情報）
└── CLAUDE.md            # Claude Code 用のプロジェクト説明
```

## セットアップ

### 1. 前提条件

- Node.js 18+
- Claude Code が認証済み（`claude login` 済み）、または `ANTHROPIC_API_KEY` を設定
- Git が設定済み

### 2. Discord Bot の作成

1. [Discord Developer Portal](https://discord.com/developers/applications) にアクセス
2. "New Application" → 名前を入力（例: `Claude Dev`）
3. "Bot" タブ → "Add Bot"
4. **必要な設定:**
   - `MESSAGE CONTENT INTENT` → ON（必須）
   - `SERVER MEMBERS INTENT` → ON
   - `PRESENCE INTENT` → OFF（不要）
5. "Reset Token" → トークンをコピー
6. "OAuth2" → "URL Generator"
   - Scopes: `bot`
   - Bot Permissions: `Send Messages`, `Read Message History`, `Add Reactions`, `Manage Messages`, `Embed Links`
7. 生成されたURLでBotをサーバーに招待

### 3. インストール

```bash
git clone <this-repo>
cd discord-claude-dev
npm install
```

### 4. 環境変数

```bash
cp .env.example .env
```

`.env` を編集:

```env
DISCORD_TOKEN=your_bot_token_here
ALLOWED_USER_IDS=あなたのDiscordユーザーID
# claude login 済みであれば不要。未ログインの場合は ANTHROPIC_API_KEY を設定
# ANTHROPIC_API_KEY=sk-ant-...
# 起動・停止通知を送るチャンネル（省略可）
# NOTIFY_CHANNEL_ID=123456789012345678
```

**ユーザーIDの取得方法:**
Discord設定 → 詳細設定 → 開発者モード ON → 自分のアイコンを右クリック → IDをコピー

### 5. 起動

```bash
npm start
```

`npm start` は `launcher.js` 経由で Bot を起動します。`launcher.js` は以下を提供します:

- **ファイル監視** — `.js` ファイルの変更を検知して自動再起動
- **構文チェック** — 再起動前に `node --check` で構文エラーを検出（壊れたコードでの再起動を防止）
- **クラッシュ復旧** — 異常終了時に自動リスタート（60秒間に5回以上クラッシュした場合は停止）
- **グレースフルシャットダウン** — 実行中のタスクを安全に終了してから再起動

直接起動する場合（ランチャーなし）:

```bash
npm run start:direct
```

バックグラウンドで常時起動する場合:

```bash
# pm2 を使う場合
npm install -g pm2
pm2 start launcher.js --name claude-dev
pm2 save
pm2 startup  # OS起動時に自動起動

# systemd を使う場合は下記参照
```

<details>
<summary>systemd の設定例</summary>

`/etc/systemd/system/claude-dev.service`:

```ini
[Unit]
Description=Discord Claude Dev Bot
After=network.target

[Service]
Type=simple
User=your_username
WorkingDirectory=/path/to/discord-claude-dev
ExecStart=/usr/bin/node launcher.js
Restart=on-failure
RestartSec=10
EnvironmentFile=/path/to/discord-claude-dev/.env

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable claude-dev
sudo systemctl start claude-dev
```
</details>

## 使い方

### プロジェクトの登録

Discordの任意のチャンネルで:

```
!register my-app /home/user/projects/my-app
```

→ そのチャンネルが `my-app` プロジェクトの作業チャンネルになる

### 開発の指示

普通にメッセージを送るだけ:

```
ログインページをshadcn/uiで作って。メールとパスワードのフォームで。
```

→ Claude Agent SDK が実行される
→ 結果がDiscordに返される
→ コミットするかの確認ボタンが表示される

会話はチャンネルごとにセッションが維持されるため、前の指示を踏まえた追加の指示が可能です（30分無操作でセッション自動クリア）。

### コマンド一覧

| コマンド | 説明 |
|---------|------|
| `!help` | ヘルプ表示 |
| `!register <名前> <パス>` | チャンネルにプロジェクト登録 |
| `!unregister` | 登録解除 |
| `!projects` | 全プロジェクト一覧 |
| `!status` | git status |
| `!diff` | 変更差分 |
| `!log` | 直近のコミット |
| `!commit <メッセージ>` | 手動コミット |
| `!discard` | 未コミットの変更を破棄 |
| `!abort` | 実行中タスクを中断 |
| `!reset` | セッションをリセット（会話履歴クリア） |
| `!session` | 現在のセッション情報を表示 |

## 運用のコツ

### 指示の出し方

❌ 「アプリ作って」（広すぎる）

✅ 「/loginのページコンポーネントを作って。メールとパスワードのinput、ログインボタン、shadcn/uiのCardで囲む」

**ポイント:**
- 1回の指示は1つの機能単位
- 使うライブラリやコンポーネントを明示
- ファイル名やパスを指定するとブレない

### CLAUDE.md を活用する

プロジェクトルートに `CLAUDE.md` を置いておくと、Claude Code がプロジェクトの文脈を理解する:

```markdown
# プロジェクト概要
Next.js 14 + App Router のWebアプリ

# 技術スタック
- Next.js 14 (App Router)
- TypeScript
- Tailwind CSS + shadcn/ui
- Supabase (認証 + DB)

# ディレクトリ構成
src/app/       - ページ
src/components/ - UIコンポーネント
src/lib/       - ユーティリティ

# コーディング規約
- コンポーネントは関数コンポーネント + TypeScript
- スタイルは Tailwind のみ（CSS ファイル不要）
- Server Components をデフォルトにする
```

## セキュリティ

- `ALLOWED_USER_IDS` で許可ユーザーを制限（必須）
- Discordサーバー自体を非公開にする
- Bot のトークンは絶対に公開しない
- `.env` は `.gitignore` に入れる

## 今後の拡張アイデア

- [ ] スレッド対応（タスクごとにスレッドを作成）
- [ ] スクリーンショット添付（Playwright でプレビューを撮影）
- [ ] Vercel デプロイURL の自動通知
- [x] 会話の継続（セッション管理 — 実装済み、30分で自動クリア）
- [x] コミットメッセージの自動生成（差分情報から自動生成 — 実装済み）
- [ ] ブランチ自動作成（タスクごと）
