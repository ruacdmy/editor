import { readFileSync, existsSync } from 'node:fs';
import { parseArgs, parseEnv } from 'node:util';
import { signDraftToken } from '../src/shared/token';

const { values } = parseArgs({
  options: {
    sub: { type: 'string', default: '123456789012345678' },
    name: { type: 'string', default: 'テスト投稿者' },
    ttl: { type: 'string', default: '3600' },
    url: { type: 'string', default: 'http://127.0.0.1:8787' },
  },
});
const secret =
  process.env.DRAFT_TOKEN_SECRET ||
  (existsSync('.dev.vars')
    ? parseEnv(readFileSync('.dev.vars', 'utf8')).DRAFT_TOKEN_SECRET
    : undefined);
if (!secret?.trim())
  throw new Error('環境変数または .dev.vars に DRAFT_TOKEN_SECRET を設定してください。');
const ttl = Number(values.ttl);
if (!Number.isSafeInteger(ttl) || ttl <= 0)
  throw new Error('--ttl は正の整数（秒）を指定してください。');
const url = new URL(values.url);
url.searchParams.set(
  'token',
  await signDraftToken(
    {
      sub: values.sub,
      name: values.name,
      exp: Math.floor(Date.now() / 1000) + ttl,
      jti: crypto.randomUUID(),
    },
    secret,
  ),
);
process.stdout.write(url.href + '\n');
