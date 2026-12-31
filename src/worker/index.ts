import { Hono } from 'hono';
import { z } from 'zod';
import { renderMarkdownToHtml } from '../shared/markdown';
import { draftSchema, getTokyoDateString, type Session, type Submission } from '../shared/schema';
import { verifyDraftToken, type DraftTokenPayload } from '../shared/token';
import { sanitizeNewsHtml } from './sanitize';

export interface Env {
  ASSETS: Fetcher;
  DRAFT_TOKEN_SECRET: string;
  MICROCMS_SERVICE_DOMAIN: string;
  MICROCMS_WRITE_API_KEY: string;
  DISCORD_WEBHOOK_URL?: string;
  USED_TOKENS?: KVNamespace;
}

type Post = (url: string, init: RequestInit) => Promise<Response>;
interface Dependencies {
  fetch?: Post;
  now?: () => number;
}

const authErrors = {
  missing: 'リンクにトークンがありません。',
  invalid: 'リンクが正しくありません。',
  expired: 'リンクの有効期限が切れました。',
};
const created = z.object({ id: z.string().trim().min(1) });
const conflict = { code: 'used', message: 'このリンクは使用済み、または送信処理中です。' };

async function finishPending(action: () => Promise<void>, failure: string) {
  try {
    await action();
  } catch {
    // pending 直後の同一キーへの書き込みが制限された場合に一度だけ再試行する。
    await new Promise((resolve) => setTimeout(resolve, 1100));
    try {
      await action();
    } catch {
      logFailure(failure);
    }
  }
}

// 外部サービスの例外には Webhook URL などの秘密情報が含まれ得る。
function logFailure(message: string) {
  // oxlint-disable-next-line no-console
  console.error(message);
}

async function logMicroCmsError(response: Response, env: Env, key: string) {
  let snippet = await response.text().catch(() => '');
  for (const secret of [key, env.DRAFT_TOKEN_SECRET, env.DISCORD_WEBHOOK_URL?.trim()]) {
    if (secret) snippet = snippet.replaceAll(secret, '[REDACTED]');
  }
  snippet = snippet.replace(/[\r\n]+/g, ' ').slice(0, 300);
  logFailure(`microCMS 送信エラー (HTTP ${response.status}): ${snippet}`);
}

async function notify(
  webhookUrl: string | undefined,
  domain: string,
  post: Post,
  { name, sub }: DraftTokenPayload,
  draft: Omit<Submission, 'webhookNotified'> & { description?: string },
) {
  const url = webhookUrl?.trim();
  if (!url) {
    logFailure('Discord Webhook が未設定です。');
    return false;
  }
  const embed = {
    title: draft.title,
    url: `https://${domain}.microcms.io/apis/news/${encodeURIComponent(draft.id)}`,
    description: draft.description,
    fields: [
      { name: '提出者', value: `${name} <@${sub}>` },
      { name: '公開日', value: draft.date },
    ],
  };
  try {
    const response = await post(url, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ embeds: [embed], allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) return true;
  } catch {
    // 下書きは作成済みなので再送を促さない。
  }
  logFailure('Discord 通知に失敗しました。');
  return false;
}

export function createApp({ fetch: post = fetch, now = Date.now }: Dependencies = {}) {
  const app = new Hono<{ Bindings: Env; Variables: { payload: DraftTokenPayload } }>();

  app.onError((_error, c) => {
    logFailure('Worker の処理に失敗しました。');
    return c.json({ code: 'internal', message: 'サーバーでエラーが発生しました。' }, 500);
  });
  app.use('*', async (c, next) => {
    await next();
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    if (
      c.req.path.startsWith('/api/') ||
      c.req.path === '/' ||
      c.req.path === '/index.html' ||
      c.res.headers.get('Content-Type')?.includes('text/html')
    ) {
      c.header('Cache-Control', 'no-store');
    }
  });
  app.use('/api/*', async (c, next) => {
    const secret = c.env.DRAFT_TOKEN_SECRET;
    if (!secret?.trim())
      return c.json({ code: 'config', message: '認証設定が不足しています。' }, 500);
    const token = /^Bearer +([^\s]+)$/i.exec(c.req.header('Authorization') ?? '')?.[1];
    if (!token) return c.json({ code: 'missing', message: authErrors.missing }, 401);
    const result = await verifyDraftToken(token, secret, Math.floor(now() / 1000));
    if (!result.ok) return c.json({ code: result.reason, message: authErrors[result.reason] }, 401);
    c.set('payload', result.payload);
    await next();
  });

  app.get('/api/session', async (c) => {
    const { sub, name, exp, jti } = c.get('payload');
    if (c.env.USED_TOKENS && (await c.env.USED_TOKENS.get(jti)) != null)
      return c.json(conflict, 409);
    return c.json({
      user: { sub, name },
      exp,
      jti,
      defaultDate: getTokyoDateString(new Date(now())),
    } satisfies Session);
  });

  app.post('/api/submit', async (c) => {
    let input: unknown;
    try {
      input = await c.req.json();
    } catch {
      return c.json({ code: 'json', message: 'JSON の形式が正しくありません。' }, 400);
    }
    const parsed = draftSchema.safeParse(input);
    if (!parsed.success) {
      return c.json(
        {
          code: 'validation',
          message: '入力内容を確認してください。',
          fields: parsed.error.flatten().fieldErrors,
        },
        400,
      );
    }
    const { title, description } = parsed.data;
    const date = parsed.data.date ?? getTokyoDateString(new Date(now()));
    const body = sanitizeNewsHtml(renderMarkdownToHtml(parsed.data.body));
    if (!body.trim()) {
      const message = '本文に表示できる内容がありません。';
      return c.json({ code: 'validation', message, fields: { body: [message] } }, 400);
    }

    const kv = c.env.USED_TOKENS;
    const domain = c.env.MICROCMS_SERVICE_DOMAIN?.trim();
    const key = c.env.MICROCMS_WRITE_API_KEY?.trim();
    if (!domain || !key)
      return c.json({ code: 'config', message: '下書きの送信設定が不足しています。' }, 500);
    const payload = c.get('payload');
    const { jti, exp } = payload;
    if (kv) {
      if ((await kv.get(jti)) != null) return c.json(conflict, 409);
      await kv.put(jti, 'pending', { expirationTtl: 60 });
    }
    let id: string | undefined;
    try {
      const cmsDate = new Date(`${date}T00:00:00+09:00`).toISOString();
      const response = await post(`https://${domain}.microcms.io/api/v1/news?status=draft`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json', 'X-MICROCMS-API-KEY': key },
        body: JSON.stringify({ title, body, date: cmsDate, description }),
        signal: AbortSignal.timeout(20000),
      });
      if (response.ok) {
        id = created.parse(await response.json()).id;
      } else {
        await logMicroCmsError(response, c.env, key);
      }
    } catch (error) {
      logFailure(`microCMS 送信エラー: ${error instanceof Error ? error.name : 'unknown'}`);
    }
    if (!id) {
      if (kv) await finishPending(() => kv.delete(jti), 'KV の処理中マークの削除に失敗しました。');
      return c.json(
        {
          code: 'microcms',
          message: 'microCMS への送信に失敗しました。時間をおいて再度お試しください。',
        },
        502,
      );
    }

    if (kv)
      await finishPending(
        () => kv.put(jti, 'used', { expirationTtl: Math.max(60, exp - Math.floor(now() / 1000)) }),
        '作成済み下書きの使用済みマークの保存に失敗しました。',
      );
    const webhookNotified = await notify(c.env.DISCORD_WEBHOOK_URL, domain, post, payload, {
      id,
      title,
      date,
      description,
    });
    return c.json({ id, title, date, webhookNotified } satisfies Submission, 201);
  });
  app.all('/api/*', (c) => c.json({ code: 'not_found', message: 'API が見つかりません。' }, 404));
  app.get('*', (c) => {
    // /index.html の正規化リダイレクトと、Assets へのトークンの転送を避ける。
    if (c.req.path === '/' || c.req.path === '/index.html') {
      return c.env.ASSETS.fetch(new Request(new URL('/', c.req.url)));
    }
    return c.env.ASSETS.fetch(c.req.raw);
  });
  return app;
}

export default createApp();
