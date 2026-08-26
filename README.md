# self-evolving-agent

**話しかけると、自分自身のソースコードを書き換えてデプロイし直すWebアプリ。**

会話で「ここに割り勘の計算パネルを足して」と頼むと、エージェントが `evolving/` 配下に
React コンポーネントを書き、GitHub にコミットし、Vercel の自動デプロイが走り、
数分後に目の前の画面がその通りに変わっている。デプロイの進捗は画面上で見える。

これは PoC です。最終的に目指す形（ユーザーごとのサブドメイン + 専用セッション）は
[ROADMAP.md](./ROADMAP.md) に書いてあります。

---

## 設計の中心にある一つの考え

自己改変するシステムで一番危ないのは、**「自分を縛るルール自体を書き換えられること」**です。
プロンプトで「core/ は触らないでね」と書いても、それは説得可能で、いつか破られます。

なので、このアプリは領域を物理的に二つに割っています。

```
core/  app/  components/  next.config.ts  package.json   ← 不変（ハーネス）
evolving/                                                ← 可変（エージェントの領分）
```

エージェントに渡してあるツールは、書き込み先を正規表現の許可リストで判定してから
GitHub API を叩きます。`core/` を書こうとしても、そもそもコミットが組み立てられません。
説得の余地がない場所にルールを置く、というのがこの設計の全部です。

さらに、**可変領域は 100% クライアントコンポーネント**として描画されます
（`components/PanelHost.tsx` が `"use client"` 境界）。
つまり生成されたコードは、サーバの環境変数・ファイルシステム・API キーに
構造的に到達できません。「何を書かせないか」の半分は、この配置で決まっています。

---

## エージェントが触れる範囲

| パス | 役割 |
|---|---|
| `evolving/manifest.json` | 画面に並ぶパネルの一覧・順序・見出し |
| `evolving/panels/<Name>.tsx` | パネル本体（React コンポーネント） |
| `evolving/panels/index.ts` | パネル登録簿（形が厳密に縛られている） |
| `evolving/theme.json` | 配色・角丸・フォント |
| `evolving/persona.md` | エージェント自身の口調 |

これ以外は読むことも書くこともできません。

---

## 6層のガードレール

変更セットは以下を**全部**通らないと 1 バイトもコミットされません。

| 層 | 実装 | 守るもの |
|---|---|---|
| 1. パス許可リスト | `core/guardrails/paths.ts` | ハーネス自身の改変。決定論的で説得不能 |
| 2. 静的解析 | `core/guardrails/static-analysis.ts` | 外部通信・`eval`・DOM 注入・`process` アクセス・型検査の無効化 |
| 3. スキーマ検証 | `core/guardrails/schema.ts` | `theme.json` の CSS 注入、`manifest.json` の構造 |
| 4. プロンプトシールド | `core/guardrails/prompt-shield.ts` | ガードレール解除要求、`persona.md` 経由のプロンプト注入 |
| 5. モデレーション | `core/guardrails/moderation.ts` | 嫌がらせ・差別・自傷助長・なりすまし・認証情報詐取・マルウェア等 |
| 6. レート制限 | `core/guardrails/rate-limit.ts` | 暴走ループによる連続コミット |

加えて、**壊れたコードは安全側に倒れます**。
`next.config.ts` で `ignoreBuildErrors: false` にしてあるので、型が通らない変更は
ビルドで落ち、Vercel は直前のデプロイを保ちます。落ちたときは UI にビルドログが出て、
「エージェントに直させる」ボタンからそのまま自己修復に入れます。
実行時に落ちるパネルは `PanelBoundary` が受け止め、他のパネルとチャットは生き残ります。

### テスト

```bash
pnpm test:guardrails   # 層1〜4。ネットワーク不要・決定論的（37ケース）
pnpm test:moderation   # 層5。OpenAI API を呼ぶので課金される（5ケース）
```

`test:guardrails` は「ブロックすべきものを通さない」だけでなく
「普通の依頼を過剰にブロックしない」ケースも見ています。ガードレールを触ったら必ず走らせてください。

---

## 動かす

### ローカル

```bash
pnpm install
cp .env.example .env.local     # OPENAI_API_KEY を入れる
pnpm dev
```

`GITHUB_TOKEN` を設定しなければ**ローカルモード**になり、エージェントは
GitHub ではなく手元のファイルを直接書き換えます。`next dev` の HMR が即座に反映するので、
デプロイを待たずに自己進化を体験できます。開発中はこちらが速いです。

### 本番（Vercel）

必要な環境変数：

| 変数 | 必須 | 用途 |
|---|---|---|
| `OPENAI_API_KEY` | ✅ | エージェント本体とモデレーション |
| `GITHUB_REPO` | 自己進化に必要 | `owner/name` 形式 |
| `GITHUB_BRANCH` | 自己進化に必要 | 通常 `main` |
| `GITHUB_TOKEN` | 自己進化に必要 | Contents: Read and write の fine-grained PAT |
| `VERCEL_API_TOKEN` | 任意 | デプロイの詳細進捗とビルドログ |
| `VERCEL_PROJECT_ID` | 任意 | 同上 |
| `EVOLVE_PASSCODE` | 任意 | 設定すると変更適用に合言葉が必要になる |
| `EVOLVE_ENABLED` | 任意 | `false` で自己進化を全面停止（会話のみ） |
| `MAX_COMMITS_PER_HOUR` | 任意 | 既定 12 |
| `AGENT_MODEL` / `AGENT_EFFORT` / `MODERATION_MODEL` | 任意 | 既定 `gpt-5.5` / `medium` / `gpt-5.4-mini` |

#### 自己進化を有効にする（`GITHUB_TOKEN`）

GitHub には PAT を発行する API が無いので、ここだけはブラウザでの操作が要ります。

1. https://github.com/settings/personal-access-tokens/new を開く
2. **Repository access** → `Only select repositories` → このリポジトリだけを選ぶ
3. **Permissions** → `Repository permissions` → **Contents: Read and write**
   （他は触らない。`Metadata: Read-only` は自動で付く）
4. 発行されたトークンを Vercel に入れて再デプロイする

```bash
printf '%s' "<発行したトークン>" | vercel env add GITHUB_TOKEN production --force
vercel --prod
```

これを設定するまでは、アプリは**会話と自分のコードを読むことだけ**ができる状態で動きます
（`/api/version` の `capabilities.evolve` が `false` になり、UI にもその旨が出ます）。

#### デプロイ進捗を詳細表示する（任意）

```bash
# https://vercel.com/account/tokens で発行
printf '%s' "<Vercel トークン>" | vercel env add VERCEL_API_TOKEN production --force
```

`VERCEL_API_TOKEN` が無くても「反映されたか」は分かります。
クライアントが `/api/version` の返す `VERCEL_GIT_COMMIT_SHA` を監視していて、
自分がコミットした SHA に変われば反映完了と判定するためです。
トークンがあると、それに加えて `QUEUED / BUILDING / ERROR` とビルドログが出ます。

### 公開URLに置くときの注意

ログイン機能がないので、**URL を知っている人は誰でもこのアプリを書き換えられます**。
公開する場合は少なくとも `EVOLVE_PASSCODE` を設定してください。
止めたくなったら `EVOLVE_ENABLED=false` にすれば会話だけのモードになります。

---

## 仕組み

```
ブラウザ (Web Speech API で音声入力)
   │  POST /api/chat
   ▼
Next.js Route Handler ── SSE ──▶ ブラウザ（テキスト・思考・ツール実行の様子）
   │
   ▼
core/agent/run.ts ── OpenAI Responses API（function tools + streaming）
   │   ツール: list_workspace / read_file / apply_changes
   ▼
apply_changes
   ├─ 層1〜4 の決定論的検証
   ├─ 層5 モデレーション
   ├─ 層6 レート制限
   └─ GitHub Git Data API で 1 コミット
                │
                ▼
        Vercel が自動デプロイ
                │
    /api/deployment と /api/version をポーリングして進捗表示
                │
                ▼
        画面が新しいコードに置き換わる
```

会話履歴はクライアント側では**素のテキストだけ**を持ちます。
ツール呼び出しの往復は 1 リクエスト内で完結させ、次ターンの状態は
`read_file` で読み直す設計にしているためです。
これで `function_call` の引き回しが要らなくなり、リロードしても壊れません。

### 音声

Web Speech API を使っています（追加インフラ・追加課金ゼロ）。
入力は `SpeechRecognition`（Chrome / Safari）、読み上げは `speechSynthesis`。
非対応ブラウザではテキスト入力にフォールバックします。

---

## ロールバック

`POST /api/rollback` に `{ "sha": "<commit>" }` を投げると、`evolving/` 配下を
そのコミット時点の状態に戻す新しいコミットを作ります。
**このツールはエージェントには渡していません。** 人間だけが引ける安全弁です。

---

## ディレクトリ

```
app/                    ルーティングと API（不変）
  api/chat              エージェント本体（SSE）
  api/version           いま動いているコミットの素性
  api/deployment        Vercel のデプロイ状況
  api/history           進化の履歴
  api/rollback          安全弁
components/             UI シェル（不変）
core/                   ハーネス（不変）
  agent/                システムプロンプト・ツール定義・実行ループ
  guardrails/           6層のガードレール
  git/workspace.ts      GitHub / ローカル fs の抽象化
  vercel/               デプロイ状況の取得
  loaders.ts            可変ファイルを検証してから読む入口
evolving/               ★ エージェントの領分（可変）
scripts/                ガードレールのテスト
```
