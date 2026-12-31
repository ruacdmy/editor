import { expect, test, spyOn } from 'bun:test';
import { createApp, type Env } from '../src/worker';
import { signDraftToken } from '../src/shared/token';

const now = Date.parse('2026-12-31T15:00:00Z');
const secret = 'test-only-secret';
const claims = { sub: '123456', name: '編集者', exp: now / 1000 + 3600, jti: 'test-jti' };
const token = await signDraftToken(claims, secret);
const draft = {
  title: ' お知らせ ',
  body: '**本文**\n\n<script>bad()</script>',
  description: '   ',
};
const webhook = 'https://discord.invalid/webhook/secret';
function setup() {
  const records = new Map<string, string>();
  const writes: [string, string, number][] = [];
  const kv = {
    async get(id: string) {
      return records.get(id) ?? null;
    },
    async put(id: string, state: string, { expirationTtl }: { expirationTtl: number }) {
      writes.push([id, state, expirationTtl]);
      records.set(id, state);
    },
    async delete(id: string) {
      records.delete(id);
    },
  };
  const env: Env = {
    ASSETS: {
      async fetch() {
        return new Response('<html></html>', {
          headers: { 'Content-Type': 'text/html; charset=UTF-8', 'Cache-Control': 'public' },
        });
      },
    } as unknown as Fetcher,
    DRAFT_TOKEN_SECRET: secret,
    MICROCMS_SERVICE_DOMAIN: 'test',
    MICROCMS_WRITE_API_KEY: 'api-secret',
    DISCORD_WEBHOOK_URL: webhook,
    USED_TOKENS: kv as unknown as KVNamespace,
  };
  const calls: { url: string; init: RequestInit }[] = [];
  const upstream = {
    cms: () => Response.json({ id: 'abc123' }, { status: 201 }),
    discord: () => new Response(null, { status: 204 }),
  };
  const app = createApp({
    now: () => now,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return url === webhook ? upstream.discord() : upstream.cms();
    },
  });
  const session = (value = token) =>
    app.request(
      '/api/session',
      { headers: value ? { Authorization: 'Bearer ' + value } : {} },
      env,
    );
  const submit = (data: unknown = draft, value = token) =>
    app.request(
      '/api/submit',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + value, 'Content-Type': 'application/json' },
        body: typeof data === 'string' ? data : JSON.stringify(data),
      },
      env,
    );
  return { app, env, session, submit, records, writes, calls, upstream };
}

test('HTML、API、認証エラーにセキュリティヘッダーと no-store が付く', async () => {
  const { app, env, session, submit } = setup();
  for (const response of [
    await app.request('/', {}, env),
    await app.request('/index.html', {}, env),
    await session(),
    await session(''),
    await submit(),
  ]) {
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  }
});
test('セッションの内容と東京の日付、使用済み・処理中の拒否', async () => {
  const { session, records } = setup();
  const response = await session();
  const { sub, name, exp, jti } = claims;
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    user: { sub, name },
    exp,
    jti,
    defaultDate: '2027-01-01',
  });
  for (const state of ['used', 'pending']) {
    records.set(jti, state);
    expect((await session()).status).toBe(409);
  }
});
test('両 API で欠落・署名不正・期限切れを区別、秘密鍵未設定は 500', async () => {
  const { session, submit, env, calls } = setup();
  const expired = await signDraftToken({ ...claims, exp: now / 1000 }, secret);
  for (const [code, value] of Object.entries({ missing: '', invalid: 'bad', expired })) {
    for (const response of [await session(value), await submit(draft, value)]) {
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ code });
    }
  }
  env.DRAFT_TOKEN_SECRET = '';
  expect((await session()).status).toBe(500);
  expect((await submit()).status).toBe(500);
  expect(calls).toHaveLength(0);
});
test('下書き HTML と通知内容を検証し、同一 jti の再送を拒否', async () => {
  const { submit, writes, calls, env } = setup();
  env.MICROCMS_SERVICE_DOMAIN = ' test\n';
  env.MICROCMS_WRITE_API_KEY = '\tapi-secret ';
  const response = await submit();
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({
    id: 'abc123',
    title: 'お知らせ',
    date: '2027-01-01',
    webhookNotified: true,
  });
  expect(writes).toEqual([
    [claims.jti, 'pending', 60],
    [claims.jti, 'used', 3600],
  ]);
  expect(calls).toHaveLength(2);
  const cms = calls[0]!;
  expect(cms.url).toBe('https://test.microcms.io/api/v1/news?status=draft');
  expect(cms.init.method).toBe('POST');
  expect(cms.init.redirect).toBe('manual');
  expect(cms.init.headers).toEqual({
    'Content-Type': 'application/json',
    'X-MICROCMS-API-KEY': 'api-secret',
  });
  const article = JSON.parse(String(cms.init.body));
  expect(article).not.toHaveProperty('description');
  expect(article.date).toBe('2026-12-31T15:00:00.000Z');
  expect(article.title).toBe('お知らせ');
  expect(article.body.trim()).toBe('<p><strong>本文</strong></p>');
  const discord = calls[1]!;
  expect(discord.url).toBe(webhook);
  expect(discord.init.method).toBe('POST');
  expect(discord.init.redirect).toBe('manual');
  const notification = JSON.parse(String(discord.init.body));
  expect(notification.allowed_mentions).toEqual({ parse: [] });
  expect(notification.embeds[0]).toMatchObject({
    title: 'お知らせ',
    url: 'https://test.microcms.io/apis/news/abc123',
  });
  expect(String(discord.init.body)).toContain('編集者 <@123456>');
  expect(notification.embeds[0].fields).toContainEqual({ name: '公開日', value: '2027-01-01' });
  expect((await submit()).status).toBe(409);
  expect(calls).toHaveLength(2);
});
test('KV なしでも日付と概要を指定して送信できる', async () => {
  const { submit, env, calls } = setup();
  delete env.USED_TOKENS;
  const article = { ...draft, date: '2026-04-01', description: ' @everyone 概要 ' };
  const response = await submit(article);
  expect(response.status).toBe(201);
  expect(await response.json()).toMatchObject({ date: article.date });
  expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({
    date: '2026-03-31T15:00:00.000Z',
    description: '@everyone 概要',
  });
  const embed = JSON.parse(String(calls[1]!.init.body)).embeds[0];
  expect(embed.description).toBe('@everyone 概要');
  expect(embed.fields).toContainEqual({ name: '公開日', value: article.date });
});
test('不正 JSON、フォーム不備とサニタイズ後に空の本文はロック前に 400', async () => {
  const { submit, writes, calls } = setup();
  expect((await submit('{')).status).toBe(400);
  for (const [field, value] of Object.entries({
    title: ' ',
    body: '<script>alert(1)</script>',
    date: '2026-02-30',
  })) {
    const response = await submit({ ...draft, [field]: value });
    expect(response.status).toBe(400);
    expect(await response.json()).toHaveProperty('fields.' + field);
  }
  expect(writes).toHaveLength(0);
  expect(calls).toHaveLength(0);
});
test('microCMS の HTTP エラーはステータスと秘密情報を伏せた本文の先頭 300 文字だけを記録', async () => {
  const { upstream, submit, env } = setup();
  env.MICROCMS_WRITE_API_KEY = ' api-secret ';
  const log = spyOn(console, 'error').mockImplementation(() => {});
  try {
    for (const status of [400, 403]) {
      const body = `invalid\r\ndate\napi-secret ${secret} ${webhook} ${'x'.repeat(300)}`;
      upstream.cms = () => new Response(body, { status });
      const response = await submit();
      expect(response.status).toBe(502);
      expect(await response.json()).toEqual({
        code: 'microcms',
        message: 'microCMS への送信に失敗しました。時間をおいて再度お試しください。',
      });
      const snippet = 'invalid date [REDACTED] [REDACTED] [REDACTED] '.padEnd(300, 'x');
      expect(log).toHaveBeenCalledWith(`microCMS 送信エラー (HTTP ${status}): ${snippet}`);
    }
    expect(log).toHaveBeenCalledTimes(2);
  } finally {
    log.mockRestore();
  }
});
test('microCMS の障害時は 502、秘密情報を返さず pending を解除して再試行可能', async () => {
  const { upstream, records, submit, calls } = setup();
  const success = upstream.cms;
  const log = spyOn(console, 'error').mockImplementation(() => {});
  try {
    for (const fail of [
      () => Response.redirect('https://redirect.invalid/', 307),
      () => new Response('api-secret', { status: 500 }),
      () => {
        throw new TypeError('api-secret');
      },
      () => Response.json({ error: 'api-secret' }),
    ]) {
      upstream.cms = fail;
      const response = await submit();
      expect(response.status).toBe(502);
      expect(await response.text()).not.toContain('api-secret');
      expect(records.has(claims.jti)).toBe(false);
    }
    expect(log.mock.calls).toEqual([
      ['microCMS 送信エラー (HTTP 307): '],
      ['microCMS 送信エラー (HTTP 500): [REDACTED]'],
      ['microCMS 送信エラー: TypeError'],
      ['microCMS 送信エラー: ZodError'],
    ]);
  } finally {
    log.mockRestore();
  }
  expect(calls.some((c) => c.url === webhook)).toBe(false);
  upstream.cms = success;
  expect((await submit()).status).toBe(201);
});
test('Webhook 失敗・未設定でも 201、短い残存期限は 60 秒に切り上げる', async () => {
  const log = spyOn(console, 'error').mockImplementation(() => {});
  try {
    const short = await signDraftToken({ ...claims, exp: now / 1000 + 5 }, secret);
    for (const kind of ['redirect', 'http', 'network', 'disabled']) {
      const { submit, upstream, env, writes } = setup();
      if (kind === 'disabled') delete env.DISCORD_WEBHOOK_URL;
      upstream.discord = () => {
        if (kind === 'redirect') return Response.redirect('https://redirect.invalid/', 302);
        if (kind === 'network') throw new Error(webhook);
        return new Response(null, { status: 429 });
      };
      const response = await submit(draft, short);
      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({ webhookNotified: false });
      expect(writes[1]).toEqual([claims.jti, 'used', 60]);
    }
    expect(log).toHaveBeenCalledTimes(4);
    expect(JSON.stringify(log.mock.calls)).not.toContain(webhook);
  } finally {
    log.mockRestore();
  }
});
