import { z } from 'zod';

const payloadSchema = z.object({
  sub: z.string().min(1),
  name: z.string().min(1),
  exp: z.number().int().safe(),
  jti: z.string().min(1),
});
export type DraftTokenPayload = z.infer<typeof payloadSchema>;
type Verification =
  | { ok: true; payload: DraftTokenPayload }
  | { ok: false; reason: 'invalid' | 'expired' };

const encoder = new TextEncoder();
function encode(bytes: Uint8Array) {
  let data = '';
  for (const byte of bytes) data += String.fromCharCode(byte);
  return btoa(data).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decode(part: string) {
  if (!/^[\w-]+$/.test(part)) throw new Error('Invalid base64url');
  const bytes = Uint8Array.from(atob(part.replaceAll('-', '+').replaceAll('_', '/')), (c) =>
    c.charCodeAt(0),
  );
  // atob は末尾の未使用ビットが非ゼロでも受け付ける。
  if (encode(bytes) !== part) throw new Error('Non-canonical base64url');
  return bytes;
}

function importKey(secret: string, usage: 'sign' | 'verify') {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage],
  );
}

export async function signDraftToken(payload: DraftTokenPayload, secret: string) {
  payloadSchema.parse(payload);
  const part = encode(encoder.encode(JSON.stringify(payload)));
  const mac = await crypto.subtle.sign(
    'HMAC',
    await importKey(secret, 'sign'),
    encoder.encode(part),
  );
  return part + '.' + encode(new Uint8Array(mac));
}

export async function verifyDraftToken(
  token: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<Verification> {
  const invalid = { ok: false, reason: 'invalid' } as const;
  const [part, signature, extra] = token.split('.');
  if (!part || signature?.length !== 43 || extra !== undefined || !secret) return invalid;
  try {
    const bytes = decode(part);
    const valid = await crypto.subtle.verify(
      'HMAC',
      await importKey(secret, 'verify'),
      decode(signature),
      encoder.encode(part),
    );
    if (!valid) return invalid;
    const payload = payloadSchema.parse(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
    );
    return payload.exp > nowSeconds ? { ok: true, payload } : { ok: false, reason: 'expired' };
  } catch {
    return invalid;
  }
}
