import { z } from 'zod';

export const draftSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, '記事タイトルを入力してください。')
    .max(200, '記事タイトルは200文字以内にしてください。'),
  body: z
    .string()
    .trim()
    .min(1, '本文を入力してください。')
    .max(100000, '本文は10万文字以内にしてください。'),
  description: z
    .string()
    .trim()
    .max(500, '概要は500文字以内にしてください。')
    .optional()
    .transform((value) => value || undefined),
  date: z
    .union([z.string().date('正しい公開日を指定してください。'), z.literal('')])
    .optional()
    .transform((value) => value || undefined),
});

const tokyoDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' });
export function getTokyoDateString(now = new Date()): string {
  return tokyoDate.format(now);
}

export interface Session {
  user: { sub: string; name: string };
  exp: number;
  jti: string;
  defaultDate: string;
}

export interface Submission {
  id: string;
  title: string;
  date: string;
  webhookNotified: boolean;
}
