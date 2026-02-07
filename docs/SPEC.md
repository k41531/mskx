# Discord Claude Dev — 仕様書

## 概要

Discord上からClaude Codeを操作してリモート開発を行うBot。
メッセージを送るだけでClaude Codeが指示を実行し、結果をDiscordスレッド内に返す。

- **ランタイム**: Node.js (ESM)
- **主要依存**: `discord.js` v14, `@anthropic-ai/claude-agent-sdk` v0.2.34
- **テスト**: Vitest

---

## アーキテクチャ

```
Discord
  │
  │  messageCreate / interactionCreate
  ▼
index.js ─── handlers/
  │              ├── commands.js       コマンド処理 (!status, !commit 等)
  │              ├── claude-request.js Claude Code実行 & スレッド管理
  │              └── interactions.js   ボタン操作 (コミット確認)
  │
  ├── claude-runner.js   SDK統合 (query, セッション, MCP)
  ├── question-bridge.js 質問ブリッジ (Claude ↔ Discord Q&A)
  ├── project-manager.js プロジェクト登録管理
  ├── git-manager.js     Git操作
  ├── session-store.js   セッション永続化
  ├── config.js          設定値一元管理
  │
  └── utils/
        ├── context.js     コンテキストID解決, スレッド名生成
        ├── discord.js     メッセージ分割送信, コミット確認Embed
        ├── permissions.js ユーザー権限チェック
        ├── logger.js      構造化ログ
        └── pid-lock.js    PIDロック (多重起動防止)

launcher.js  プロセス管理 (ファイル監視, 自動再起動, クラッシュ検知)
```

---

## コンテキストモデル

Bot内で2種類のIDを使い分ける。

| ID | 用途 | 解決ルール |
|----|------|-----------|
| `contextId` | セッション管理キー | スレッド内 → スレッドID / チャンネル → チャンネルID |
| `projectChannelId` | プロジェクト解決 | スレッド内 → 親チャンネルID / チャンネル → チャンネルID |

これにより、同じチャンネルに複数スレッド（複数セッション）が共存でき、すべてが同一プロジェクトに紐付く。

---

## スレッド管理

### 動作

1. **チャンネルでメッセージ送信** → メッセージに対してスレッドを自動作成し、応答はスレッド内に送信
2. **スレッド内でメッセージ送信** → そのスレッドでセッションを継続
3. **手動作成スレッド内** → 正常動作（親チャンネルでプロジェクト解決）

### スレッド名

プロンプトの先頭行から生成。最大100文字、超過時は99文字+"…"で切り詰め。
空プロンプトの場合は `"Claude Code"` を使用。

### 設定

| 項目 | 値 |
|------|-----|
| 自動アーカイブ | 24時間 (1440分) |
| 名前最大長 | 100文字 |

---

## コマンド一覧

### プロジェクト管理

| コマンド | 説明 | ID解決 |
|---------|------|--------|
| `!register <名前> <パス>` | チャンネルにプロジェクトを登録 | `projectChannelId` |
| `!unregister` | 登録を解除 | `projectChannelId` |
| `!projects` | 全登録プロジェクト一覧 | — |

### 開発

| コマンド | 説明 | ID解決 |
|---------|------|--------|
| (テキスト送信) | Claude Codeが指示を実行 | `projectChannelId` (プロジェクト) / `contextId` (セッション) |
| `!abort` | 実行中タスクを中断 | `contextId` |

### Git操作

| コマンド | 説明 | ID解決 |
|---------|------|--------|
| `!status` | ブランチ名 + 変更ファイル一覧 | `projectChannelId` |
| `!diff` | `git diff HEAD` の出力 | `projectChannelId` |
| `!log` | 直近5コミット | `projectChannelId` |
| `!commit <メッセージ>` | 手動コミット & プッシュ | `projectChannelId` |
| `!discard` | 未コミット変更をすべて破棄 | `projectChannelId` |

### セッション管理

| コマンド | 説明 | ID解決 |
|---------|------|--------|
| `!reset` | セッション（会話履歴）をリセット | `contextId` |
| `!session` | セッション情報表示 (ID, ステータス, アイドル時間) | `contextId` |
| `!help` | コマンド一覧をEmbed表示 | — |

---

## Claude Code実行フロー

```
ユーザーがメッセージ送信
  │
  ├─ プロジェクト未登録 → エラー返信
  │
  ├─ スレッド解決
  │    ├─ チャンネル → message.startThread() で新規作成
  │    └─ スレッド内 → そのまま使用
  │
  ├─ 同時実行チェック (isRunning)
  │    └─ 実行中 → スレッドに「⏳ 実行中」メッセージ
  │
  ├─ ⏳ リアクション (元メッセージに付与)
  │
  ├─ runClaude() 実行
  │    ├─ SDK query() 呼び出し
  │    ├─ MCP ask_user ツール (質問ブリッジ)
  │    └─ セッション管理 (resume / init)
  │
  ├─ 完了
  │    ├─ ✅ or ❌ リアクション (元メッセージ)
  │    ├─ 出力をスレッドに送信
  │    └─ Git変更あり → コミット確認ボタン (スレッドに送信)
  │
  └─ 例外
       ├─ 💥 リアクション (元メッセージ)
       └─ エラーメッセージ (スレッドに送信)
```

### リアクション

リアクションは常に**元のメッセージ**に付与される（スレッドではない）。

| リアクション | 意味 |
|------------|------|
| ⏳ | 実行中 |
| ✅ | 正常完了 |
| ❌ | エラー終了 |
| 💥 | 予期しない例外 |

---

## コミットワークフロー

Claude Code実行後、Gitリポジトリに変更がある場合:

1. 変更のサマリーとdiff統計をEmbed表示
2. 3つのボタンを表示:

| ボタン | 動作 |
|-------|------|
| ✅ Commit & Push | プロンプトからConventional Commits形式でメッセージ自動生成、コミット&プッシュ |
| ❌ Discard | `git checkout -- . && git clean -fd` で全変更破棄 |
| 🔄 Hold | 変更を保留。後で `!commit` or `!discard` で操作 |

コミットメッセージ生成: プロンプトの先頭行を使い `feat:` / `fix:` / `refactor:` 等のプレフィックスを自動付与。

---

## 質問ブリッジ

Claude Codeが実行中にユーザーへ質問できる仕組み。

### フロー

```
Claude Code → ask_user MCP呼び出し
  │
  ├─ question-bridge.js → Discordに質問Embed送信
  │
  ├─ ユーザーが返信 → 回答をClaude Codeに返却
  │
  ├─ 2分タイムアウト → "（回答なし — タイムアウト）" を返却
  │
  └─ !abort → タスク全体を中断
```

### 制約

- 1チャンネル(スレッド)につき同時に1つの質問のみ
- 質問中も `!abort` で中断可能
- タスク完了時・シャットダウン時に未回答質問は自動キャンセル

---

## セッション管理

### ライフサイクル

```
初回メッセージ → セッション作成 (sessionId=null)
  │
  ├─ SDK init → sessionId取得 → ディスクに永続化
  │
  ├─ 次回メッセージ → resume (同じsessionId)
  │
  ├─ 30分アイドル → 自動クリア (5分間隔チェック)
  │
  ├─ !reset → セッション削除
  │
  └─ セッション期限切れ → 自動リセット & 1回リトライ
```

### セッション状態

| フィールド | 永続化 | 説明 |
|-----------|--------|------|
| `sessionId` | Yes | Claude Code SDK のセッションID |
| `lastActivity` | Yes | 最終アクティビティのタイムスタンプ |
| `running` | No | 実行中フラグ（同時実行防止） |
| `abortController` | No | 中断用AbortController |

### 永続化

- 保存先: `data/sessions.json`
- アトミック書き込み (`.tmp` → `rename`)
- 保存タイミング: init時、reset時、セッションクリア時

---

## SDK統合

### query() オプション

| オプション | 値 |
|-----------|-----|
| `permissionMode` | `bypassPermissions` |
| `maxTurns` | 30 |
| `timeout` | 10分 |

### 許可ツール

```
Read, Write, Edit, Glob, Grep
Bash(npm run *), Bash(npx *), Bash(node *)
Bash(cat *), Bash(ls *), Bash(find *)
Bash(grep *), Bash(head *), Bash(tail *), Bash(wc *)
mcp__discord__ask_user
```

**意図的に除外**: git操作（Bot側のgit-manager.jsで管理）、sudo、rm -rf等

### MCP サーバー

`ask_user` ツールを提供するSDK MCPサーバーを実行時に生成。
`CLAUDE_CODE_STREAM_CLOSE_TIMEOUT` を質問タイムアウト+30秒に設定し、質問待ち中のストリーム切断を防止。

---

## セキュリティ & 権限

### ユーザー制限

- `ALLOWED_USER_IDS` 環境変数にDiscordユーザーIDをカンマ区切りで指定
- 許可されていないユーザーのメッセージは無視
- ボタン操作も権限チェック（エフェメラル応答で拒否）

### 安全なコマンド実行

- Git操作は `execFileSync` + 引数配列（シェルインジェクション防止）
- Claude Codeのツールはホワイトリスト制
- 危険操作（git push, rm -rf等）はBot側で管理

---

## プロセス管理

### launcher.js (変更禁止)

| 機能 | 説明 |
|------|------|
| ファイル監視 | `.js` ファイル変更で自動再起動（2秒デバウンス、構文検証あり） |
| クラッシュ検知 | 60秒以内に5回クラッシュでシャットダウン |
| グレースフルシャットダウン | SIGTERM → 子プロセスに `shutdown` メッセージ → 5秒待機 → SIGKILL |

### PIDロック

- `bot.pid` ファイルでプロセスロック
- 起動時に既存PIDの生存チェック（staleロックは自動削除）
- シャットダウン時にロック解放

### グレースフルシャットダウン (index.js)

1. メッセージリスナー解除
2. 全未回答質問キャンセル
3. 全実行中タスク中断
4. 5秒間タスク完了待機
5. Discord切断
6. PIDロック解放

### 起動/停止通知

`NOTIFY_CHANNEL_ID` 環境変数で指定したチャンネルに以下を通知:

| イベント | メッセージ |
|---------|----------|
| 起動 | `✅ Bot が起動しました` |
| クラッシュ復旧 | `🔄 クラッシュから復旧しました（復元セッション: N件）` |
| シャットダウン | `⏹️ Bot をシャットダウンしています（理由: ...）` |

---

## 設定値一覧 (config.js)

### Discord

| 定数 | 値 | 説明 |
|------|-----|------|
| `MAX_MESSAGE_LENGTH` | 1900 | メッセージ分割閾値 |
| `MAX_EMBED_DESCRIPTION` | 4000 | Embed説明文最大長 |
| `MAX_ERROR_DISPLAY` | 1500 | エラー表示最大長 |
| `MAX_SUMMARY_DISPLAY` | 500 | コミットサマリー最大長 |
| `MAX_COMMIT_DIFF_DISPLAY` | 200 | コミットdiff表示最大長 |

### Claude

| 定数 | 値 | 説明 |
|------|-----|------|
| `TIMEOUT_MS` | 600,000 (10分) | 実行タイムアウト |
| `MAX_TURNS` | 30 | 最大ターン数 |

### セッション

| 定数 | 値 | 説明 |
|------|-----|------|
| `TIMEOUT_MS` | 1,800,000 (30分) | アイドルタイムアウト |
| `CLEANUP_INTERVAL_MS` | 300,000 (5分) | クリーンアップ間隔 |

### 質問ブリッジ

| 定数 | 値 | 説明 |
|------|-----|------|
| `TIMEOUT_MS` | 120,000 (2分) | 回答待ちタイムアウト |

### スレッド

| 定数 | 値 | 説明 |
|------|-----|------|
| `AUTO_ARCHIVE_DURATION` | 1440 (24時間) | 自動アーカイブまでの時間(分) |
| `NAME_MAX_LENGTH` | 100 | スレッド名最大長 |

### シャットダウン

| 定数 | 値 | 説明 |
|------|-----|------|
| `WAIT_TIMEOUT_MS` | 5000 | タスク完了待機時間 |
| `POLL_INTERVAL_MS` | 200 | 完了チェック間隔 |

---

## 環境変数

| 変数 | 必須 | 説明 |
|------|------|------|
| `DISCORD_TOKEN` | Yes | Discord Botトークン |
| `ALLOWED_USER_IDS` | Yes | 許可ユーザーID (カンマ区切り) |
| `NOTIFY_CHANNEL_ID` | No | 起動/停止通知先チャンネルID |

---

## ファイル構成

```
discord-agent/
├── index.js              エントリポイント (Discordクライアント, イベントハンドラ)
├── launcher.js           プロセス管理 (変更禁止)
├── claude-runner.js      Claude Code SDK統合
├── question-bridge.js    質問ブリッジ
├── project-manager.js    プロジェクト登録管理
├── git-manager.js        Git操作ラッパー
├── session-store.js      セッション永続化
├── config.js             設定値一元管理
├── handlers/
│   ├── commands.js       コマンドハンドラ
│   ├── claude-request.js Claude実行 & スレッド管理
│   └── interactions.js   ボタンインタラクション
├── utils/
│   ├── context.js        コンテキストID解決, スレッド名生成
│   ├── discord.js        メッセージ分割, コミット確認Embed
│   ├── permissions.js    ユーザー権限チェック
│   ├── logger.js         構造化ログ
│   └── pid-lock.js       PIDロック
├── tests/                テスト (Vitest)
├── data/
│   ├── projects.json     プロジェクト登録データ
│   └── sessions.json     セッション永続化データ
├── .env                  環境変数 (変更禁止)
└── package.json
```

---

## 起動方法

```bash
# 本番 (launcher経由、ファイル監視+自動再起動)
npm start

# 直接起動 (launcher無し)
npm run start:direct

# 開発 (Node.js --watch)
npm run dev

# テスト
npm test
```
