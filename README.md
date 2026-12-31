# 響立うなうな学院 ニュース下書きエディタ

Discord Bot が発行した期限付き URL で Markdown を編集し、microCMS の `news` に下書きを作成します。公開操作は行いません。Cloudflare Workers の Hono API と Workers Assets で、同じオリジンから API と Vite の静的ファイルを配信します。

## ローカル開発

Bun と Node.js 22.19 以上を使います。初回は PowerShell で以下を実行します。

```powershell
bun install
Copy-Item .dev.vars.example .dev.vars
```

`.dev.vars` の例示値を開発用の値に置き換えます。認証・編集の確認には署名鍵だけが必要です。**送信ボタンは設定した microCMS と Discord に実際に送信します。** 検証用サービスを指定し、通知が不要な場合は Webhook の行を削除してください。

| 変数・バインディング      | 用途                                                                    |
| ------------------------- | ----------------------------------------------------------------------- |
| `DRAFT_TOKEN_SECRET`      | Bot と共有する署名鍵。32 バイト以上の乱数から生成した文字列を推奨       |
| `MICROCMS_SERVICE_DOMAIN` | 送信先のサービスドメイン。例として `example.microcms.io` なら `example` |
| `MICROCMS_WRITE_API_KEY`  | `news` に POST できる書き込み用のキー                                   |
| `DISCORD_WEBHOOK_URL`     | 管理者通知用 Incoming Webhook。省略可                                   |
| `ASSETS`                  | Wrangler が `dist/client` を配信するためのバインディング                |
| `USED_TOKENS`             | 使用済みリンクを記録する任意の KV バインディング                        |

```sh
bun run dev
```

別の端末で以下を実行して、表示された URL を開きます。CLI は環境変数、次に `.dev.vars` の順で署名鍵を探します。各引数は省略できます。

```sh
bun run dev:token --sub 123456789012345678 --name "テスト投稿者" --ttl 3600 --url http://127.0.0.1:8787
```

`dev` はフロントを一度ビルドして Wrangler を起動します。画面を変更しながら確認する場合は、追加で `bun run dev:client` を起動し、`--url http://localhost:5173` を指定します。Vite は API をローカルの 8787 番に転送します。

- `bun run check` で oxlint、oxfmt、型検査、Bun テストを実行します。テストは外部への送信をモックします。
- `bun run build` で Vite と Wrangler の dry-run を実行します。出力先は `dist/client` と `dist/worker` です。
- 学院サイトのサニタイズ規則を変更したら、`src/shared/html-policy.ts`、プレビューとテストにも反映してください。

## Bot と共有する仕様

Bot は `https://<エディタのホスト>/?token=<token>` を本人だけに渡します。トークンは署名付きで、内容は暗号化されていません。URL やクエリを含むログを共有しないでください。

```js
import { createHmac, randomUUID } from 'node:crypto';

const payload = {
  sub: '123456789012345678',
  name: '投稿者',
  exp: Math.floor(Date.now() / 1000) + 3600,
  jti: randomUUID(),
};
const part = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
const mac = createHmac('sha256', process.env.DRAFT_TOKEN_SECRET).update(part).digest('base64url');
const token = part + '.' + mac;
```

`sub` は Discord ユーザー ID、`name` は表示名、`jti` は発行ごとに異なる UUID です。3 項目とも空でない文字列にします。`exp` は Unix 秒の整数で、同秒から失効します。両パートはパディングなしの Base64URL です。署名対象はエンコード後の第 1 パートの UTF-8 バイト列です。

画面は URL からトークンを取り除き、メモリと `sessionStorage` で保持し、成功・認証エラー時に破棄します。`GET /api/session` と `POST /api/submit` は `Authorization: Bearer <token>` を使用します。送信 JSON は `title`、Markdown の `body`、任意の `description` と `date`（YYYY-MM-DD）です。空の概要は省略し、日付を省略すると日本時間での送信日を使います。

microCMS の日時フィールドには、`date` の日本時間 00:00 を UTC の ISO 8601 形式に変換して送信します（例として `2026-04-01` は `2026-03-31T15:00:00.000Z`）。画面へのレスポンスと Discord 通知では YYYY-MM-DD のままです。

通知失敗時も下書きが作成されていれば 201 を返します。再送せず、下書き ID を管理者に伝えてください。

入力内容はブラウザの同じオリジンで 1 件だけ `localStorage` に自動保存します。新しいリンクでも復元されます。共用端末では「下書きをクリア」で消去してください。送信成功時にも自動削除します。

## Cloudflare への設定とデプロイ

```sh
bunx wrangler login
bunx wrangler kv namespace create USED_TOKENS
```

KV を使う場合は、`wrangler.jsonc` の `kv_namespaces` のコメントを外し、返された ID を `id` に指定します。KV を使わない場合は作成・設定を省略でき、同じリンクを期限内に再利用できます。

KV 使用時は `jti` に処理中の `pending` を 60 秒保存し、作成成功時に `used` に更新します。失敗時には処理中の記録を削除します。KV の確認と書き込みは別操作なので、同時送信の厳密な排他は保証しません。

本番シークレットは次のコマンドで対話入力します。通知を使わない場合は Webhook の設定を省略します。`.dev.vars` はコミットしないでください。

```sh
bunx wrangler secret put DRAFT_TOKEN_SECRET
bunx wrangler secret put MICROCMS_SERVICE_DOMAIN
bunx wrangler secret put MICROCMS_WRITE_API_KEY
bunx wrangler secret put DISCORD_WEBHOOK_URL
bun run check
bun run build
bun run deploy
```

カスタムドメインを使う場合は Cloudflare ダッシュボードの Workers & Pages で対象 Worker を開き、設定のドメインとルートからカスタムドメインを追加します。Bot のリンク発行先もその HTTPS URL に合わせてください。
