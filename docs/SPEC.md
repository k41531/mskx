# Discord Claude Dev — 仕様書

## 概要

Discord上からClaude Codeを操作してリモート開発を行うBot。
メッセージを送るだけでClaude Codeが指示を実行し、結果をDiscordスレッド内に返す。

- **ランタイム**: Bun（TypeScript をネイティブ実行、ビルドステップ不要）
- **主要依存**: `discord.js` v14, `@anthropic-ai/claude-agent-sdk` v0.2.34
- **テスト**: Vitest v4

### 設計思想

- **融和 (Fusion)**: どんなプロジェクトでも Claude Code の Agent 作業体験を Discord に統合する
- **自己改善 (Self-improvement)**: Bot 自身のソースコードを Claude Code で修正し、検証後に安全に再起動する

この2つの関心事は APoSD (A Philosophy of Software Design) に基づき、独立した層として設計されている。

---

## アーキテクチャ

### レイヤー構造

各層は同一層または下位層のみ import 可能。`discord.js` は `discord/` + `index.ts` のみ、SDK は `agent/` のみで使用。

```
Layer 4 (エントリ):    index.ts — Discord クライアント初期化、イベントルーティング
Layer 3 (アダプタ):    discord/ — Discord 固有のアダプタ層
Layer 2 (ランタイム):  agent/   — Claude Agent SDK 統合
Layer 1 (ドメイン):    git.ts, project-manager.ts, self/
Layer 0 (基盤):        types.ts, config.ts, utils/
```

### データフロー

```
Discord メッセージ
  │
  │  messageCreate / interactionCreate
  ▼
index.ts ─── discord/
  │              ├── commands.ts          コマンド処理 (!status, !commit 等)
  │              ├── claude-request.ts    Claude実行リクエスト & スレッド管理
  │              ├── interactions.ts      ボタン操作 (コミット確認)
  │              ├── question-bridge.ts   Claude ↔ Discord 質問応答ブリッジ
  │              ├── display.ts           ストリーミング表示・メッセージ分割
  │              └── adapter.ts           コンテキストID解決・スレッド名生成
  │
  ├── agent/
  │     ├── runner.ts        タスク実行エンジン (セッション管理, SDK query)
  │     ├── session-store.ts セッション永続化
  │     └── mcp-tools.ts     MCP ツール定義 (ask_user, self/*, コミット生成)
  │
  ├── self/
  │     ├── detector.ts      自己参照判定 (cwd == BOT_ROOT)
  │     ├── safety.ts        テスト・型チェック検証、git stash スナップショット
  │     └── history.ts       自己修正履歴の記録・参照 (JSONL)
  │
  ├── git.ts                 Git操作 (SDK 非依存、execFileSync で安全実行)
  ├── project-manager.ts     プロジェクト ⇔ チャンネル マッピング
  ├── config.ts              設定値一元管理
  └── types.ts               ドメイン型定義 (discord.js / SDK 非依存)

launcher.js  プロセス管理 (ファイル監視, 自動再起動, クラッシュ検知)
```

### 型の境界

| インターフェース | 定義場所 | 役割 |
|-----------------|---------|------|
| `TaskRequest` | types.ts | discord/ → agent/ の実行要求（discord.js 型を含まない） |
| `TaskResult` | types.ts | agent/ → discord/ の実行結果 |
| `QuestionChannel` | types.ts | agent/ ↔ discord/ の質問応答ブリッジ（`{id, askQuestion, cancel}`） |
| `SafetyCheckResult` | types.ts | self/ の検証結果 |
| `ModificationRecord` | types.ts | self/ の修正履歴レコード |

`QuestionChannel` により、`agent/runner.ts` は `discord.js` の型を一切知らずに質問応答を実行できる。

---

## コンテキストモデル

Bot内で2種類のIDを使い分ける。

| ID | 用途 | 解決ルール | 解決場所 |
|----|------|-----------|---------|
| `contextId` | セッション管理キー | スレッド内 → スレッドID / チャンネル → チャンネルID | `discord/adapter.ts` |
| `projectChannelId` | プロジェクト解決 | スレッド内 → 親チャンネルID / チャンネル → チャンネルID | `discord/adapter.ts` |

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
| `!close` | スレッドをロック＆アーカイブ | `contextId` |
| `!help` | コマンド一覧をEmbed表示 | — |

### Bot管理

| コマンド | 説明 | 処理場所 |
|---------|------|---------|
| `!self` | Bot自身のディレクトリをプロジェクトとして登録 | `discord/commands.ts` |
| `!restart` | テスト・型チェック実行後にBotを再起動 | `discord/commands.ts` → `self/safety.ts` |

---

## Claude Code実行フロー

```
ユーザーがメッセージ送信
  │
  ├─ プロジェクト未登録 → エラー返信
  │
  ├─ スレッド解決 (discord/claude-request.ts)
  │    ├─ チャンネル → message.startThread() で新規作成
  │    └─ スレッド内 → そのまま使用
  │
  ├─ 同時実行チェック (isRunning)
  │    └─ 実行中 → スレッドに「⏳ 実行中」メッセージ
  │
  ├─ ⏳ リアクション (元メッセージに付与)
  │
  ├─ QuestionChannel 作成 (discord/question-bridge.ts)
  │
  ├─ runTask() 実行 (agent/runner.ts)
  │    ├─ MCP サーバー構築 (agent/mcp-tools.ts)
  │    │    ├─ discord: ask_user ツール（QuestionChannel 経由）
  │    │    └─ self: verify / safe_restart / history（自己参照時のみ）
  │    ├─ SDK query() 呼び出し (bypassPermissions)
  │    ├─ ストリーミング → onProgress コールバック
  │    ├─ セッション管理 (resume / init)
  │    └─ finally: questionChannel.cancel()
  │
  ├─ 完了
  │    ├─ ✅ or ❌ リアクション (元メッセージ)
  │    ├─ 出力をスレッドに送信
  │    └─ Git変更あり → コミット確認ボタン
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

### コミット判定

タスク実行前後の `git status --porcelain` を比較し、**タスクによる新たな変更が発生した場合のみ**コミット確認を表示する。既存の未コミット変更があっても、タスクがそれを変更しなければコミット確認は出ない。

---

## コミットワークフロー

Claude Code実行後、Gitリポジトリに変更がある場合:

1. 変更のサマリーとdiff統計をEmbed表示
2. 3つのボタンを表示:

| ボタン | 動作 |
|-------|------|
| ✅ Commit & Push | Claude Haiku でコミットメッセージ自動生成（Conventional Commits形式）、コミット&プッシュ |
| ❌ Discard | `git checkout -- . && git clean -fd` で全変更破棄 |
| 🔄 Hold | 変更を保留。後で `!commit` or `!discard` で操作 |

### コミットメッセージ生成 (agent/mcp-tools.ts)

1. `git diff` + `git diff --stat` を取得
2. Claude Haiku (`claude-haiku-4-5-20251001`) に Conventional Commits 形式で1行メッセージを生成させる
3. 30秒タイムアウト、diff は 8000文字で切り詰め
4. 生成失敗時またはフォーマット不正時は `diffStat` からフォールバック生成

---

## 質問ブリッジ

Claude Codeが実行中にユーザーへ質問できる仕組み。

### アーキテクチャ

```
agent/runner.ts ── QuestionChannel インターフェース ── discord/question-bridge.ts
                   { id, askQuestion, cancel }
```

`QuestionChannel` はドメインインターフェース（types.ts で定義）。`discord/question-bridge.ts` の `createQuestionChannel()` ファクトリが discord.js のチャンネルをラップして提供する。

### フロー

```
Claude Code → mcp__discord__ask_user MCP 呼び出し
  │
  ├─ agent/mcp-tools.ts → questionChannel.askQuestion()
  │
  ├─ discord/question-bridge.ts → Discord に質問 Embed 送信
  │
  ├─ ユーザーが返信 → 回答を Claude Code に返却
  │
  ├─ 2分タイムアウト → "（回答なし — タイムアウト）" を返却
  │
  └─ !abort → タスク全体を中断
```

### 制約

- 1チャンネル(スレッド)につき同時に1つの質問のみ
- 質問中も `!abort` で中断可能
- タスク完了時: `questionChannel.cancel()` で自動キャンセル（agent/runner.ts の finally ブロック）
- シャットダウン時: `cancelAllPendingQuestions()` で全キャンセル

---

## 自己改善

Bot自身のソースコードを Claude Code で修正する仕組み。

### 判定

`self/detector.ts` の `isSelfReferential(cwd)` がプロジェクトパスと `BOT_ROOT` を `path.resolve()` で比較。一致する場合、以下が有効化される:

1. **MCP ツール追加**: `mcp__self__verify`, `mcp__self__safe_restart`, `mcp__self__history`
2. **システムプロンプト追加**: 保護ファイルの指示、MCP ツールの使用案内

### MCP ツール (agent/mcp-tools.ts)

| ツール名 | 説明 |
|---------|------|
| `mcp__self__verify` | `bun run test` + `tsc --noEmit` を実行し、結果を返す |
| `mcp__self__safe_restart` | 検証通過時のみ再起動（SIGTERM）、失敗時は中止。修正履歴を記録 |
| `mcp__self__history` | 直近10件の自己修正履歴を表示 |

### 安全機構 (self/safety.ts)

| 関数 | 説明 |
|------|------|
| `verify(projectPath)` | テスト + 型チェック実行（各60秒タイムアウト） |
| `createSnapshot(projectPath)` | `git stash push` でスナップショット作成 |
| `rollback(projectPath)` | `git stash pop` でロールバック |

### 修正履歴 (self/history.ts)

- `data/self-modifications.jsonl` に JSONL 形式で記録
- 各レコード: `{ timestamp, prompt, filesChanged, verified }`
- `safe_restart` 時に自動記録（git status から変更ファイルを取得）

### 保護ファイル（変更禁止）

| ファイル | 理由 |
|---------|------|
| `launcher.js` | プロセス管理。変更するとBot の自動再起動が壊れる |
| `index.js` | launcher.js 互換シム |
| `.env` | シークレット情報 |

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

### 永続化 (agent/session-store.ts)

- 保存先: `data/sessions.json`
- アトミック書き込み (`.tmp` → `rename`)
- 保存タイミング: init時、reset時、セッションクリア時

---

## SDK統合 (agent/runner.ts)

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
mcp__self__verify
mcp__self__safe_restart
mcp__self__history
```

**意図的に除外**: git操作（Bot側の git.ts で管理）、sudo、rm -rf等

`mcp__self__*` ツールは常に ALLOWED_TOOLS に含まれるが、MCP サーバーは自己参照時のみ構築される。非自己参照時はツール定義自体が存在しないため呼び出し不可。

### MCP サーバー構築 (agent/mcp-tools.ts)

`buildMcpServers(cwd, questionChannel, taskPrompt)` が cwd に応じて動的にサーバーを構築:

- `questionChannel` あり → `discord` サーバー（ask_user）
- `isSelfReferential(cwd)` → `self` サーバー（verify, safe_restart, history）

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

### PIDロック (utils/pid-lock.ts)

- `bot.pid` ファイルでプロセスロック
- 起動時に既存PIDの生存チェック（staleロックは自動削除）
- シャットダウン時にロック解放

### グレースフルシャットダウン (index.ts)

1. メッセージリスナー解除
2. 全未回答質問キャンセル (`cancelAllPendingQuestions`)
3. 全実行中タスク中断 (`abortAllSessions`)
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

## 設定値一覧 (config.ts)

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

### ストリーミング

| 定数 | 値 | 説明 |
|------|-----|------|
| `FLUSH_INTERVAL_MS` | 2000 | バッファのフラッシュ間隔 |

### コミット生成

| 定数 | 値 | 説明 |
|------|-----|------|
| `GENERATE_TIMEOUT_MS` | 30,000 | Haiku タイムアウト |
| `MAX_DIFF_LENGTH` | 8,000 | diff 最大長 |

### 自己改善

| 定数 | 値 | 説明 |
|------|-----|------|
| `VERIFY_TIMEOUT_MS` | 60,000 | テスト・型チェック各タイムアウト |
| `HISTORY_FILE` | `self-modifications.jsonl` | 修正履歴ファイル名 |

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
├── launcher.js              プロセス管理 (変更禁止)
├── index.js                 launcher.js 互換シム (変更禁止)
├── index.ts                 エントリーポイント (Discord クライアント初期化)
├── config.ts                設定値一元管理
├── types.ts                 ドメイン型定義 (discord.js / SDK 非依存)
├── git.ts                   Git 操作 (純粋なシェルコマンド、SDK 非依存)
├── project-manager.ts       プロジェクト ⇔ チャンネル マッピング
├── agent/                   Claude Agent SDK 統合 (Layer 2)
│   ├── runner.ts            タスク実行エンジン・セッション管理
│   ├── session-store.ts     セッション永続化 (JSON)
│   └── mcp-tools.ts         MCP ツール定義・コミットメッセージ生成
├── discord/                 Discord アダプタ (Layer 3)
│   ├── adapter.ts           コンテキスト ID 解決・スレッド名生成
│   ├── commands.ts          コマンドルーティング
│   ├── claude-request.ts    Claude 実行リクエスト・スレッド管理
│   ├── interactions.ts      ボタンインタラクション
│   ├── display.ts           メッセージ分割・Embed・ストリーミング表示
│   └── question-bridge.ts   Claude ↔ Discord 質問応答ブリッジ
├── self/                    自己改善エンジン (Layer 1)
│   ├── detector.ts          自己参照判定
│   ├── safety.ts            テスト・型チェック検証、スナップショット
│   └── history.ts           修正履歴の記録・参照
├── utils/                   共通ユーティリティ (Layer 0)
│   ├── permissions.ts       ユーザー権限チェック
│   ├── logger.ts            構造化ログ (JSON、日次ローテーション)
│   └── pid-lock.ts          PID ロック (多重起動防止)
├── tests/                   テスト (Vitest、ソース構造をミラーリング)
│   ├── agent/               agent/ のテスト
│   ├── discord/             discord/ のテスト
│   ├── self/                self/ のテスト
│   └── utils/               utils/ のテスト
├── data/
│   ├── sessions.json        セッション永続化データ (自動生成)
│   ├── self-modifications.jsonl  自己修正履歴 (自動生成)
│   └── logs/                ログファイル (7日間保持)
├── .env                     環境変数 (変更禁止)
└── projects.json            プロジェクト登録データ (自動生成)
```

---

## 起動方法

```bash
# 本番 (launcher経由、ファイル監視+自動再起動)
bun start

# 直接起動 (launcher無し)
bun run start:direct

# 開発 (ファイル変更で自動リロード)
bun run dev

# テスト
bun run test

# 型チェック
bun run typecheck
```
