import { expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import { signDraftToken, verifyDraftToken } from '../src/shared/token';

const secret = '共有鍵+🔒';
const payload = {
  sub: '1234567890',
  name: '投稿者 うな🐟',
  exp: 1767190000,
  jti: crypto.randomUUID(),
};
function nodeSign(json: string) {
  const data = Buffer.from(json).toString('base64url');
  return data + '.' + createHmac('sha256', secret).update(data).digest('base64url');
}
const token = nodeSign(JSON.stringify(payload));
const invalid = { ok: false, reason: 'invalid' } as const;

test('日本語を含む Bot の署名とバイト単位で一致し、相互検証できる', async () => {
  expect(await signDraftToken(payload, secret)).toBe(token);
  expect(await verifyDraftToken(token, secret, payload.exp - 1)).toEqual({ ok: true, payload });
  expect(await verifyDraftToken(nodeSign(JSON.stringify(payload, null, 2)), secret, 1)).toEqual({
    ok: true,
    payload,
  });
});
test('有効期限の同秒以降は expired、署名不正を優先', async () => {
  for (const time of [payload.exp, payload.exp + 1]) {
    expect(await verifyDraftToken(token, secret, time)).toEqual({ ok: false, reason: 'expired' });
    expect(await verifyDraftToken(token, 'other', time)).toEqual(invalid);
  }
});
test('改ざん、不正な区切り・文字・パディング、壊れた JSON、スキーマ違反', async () => {
  const [data, mac] = token.split('.');
  for (const bad of [
    '',
    '.',
    data!,
    '.' + mac,
    data + '.',
    token + '.',
    token + '.a',
    token + '=',
    data + '=.' + mac,
    data + '.!' + mac!.slice(1),
    data + '.' + (mac![0] === 'a' ? 'b' : 'a') + mac!.slice(1),
    'A' + data!.slice(1) + '.' + mac,
    'A.' + mac,
    nodeSign('{'),
    nodeSign('{}'),
    ...['sub', 'name', 'exp', 'jti'].map((k) => nodeSign(JSON.stringify({ ...payload, [k]: '' }))),
  ])
    expect(await verifyDraftToken(bad, secret, 1)).toEqual(invalid);
});
