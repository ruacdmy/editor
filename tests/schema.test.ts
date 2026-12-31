import { expect, test } from 'bun:test';
import { draftSchema, getTokyoDateString } from '../src/shared/schema';
const draft = { title: ' タイトル ', body: ' 本文\n' };
test('記事の前後の空白と任意フィールドを正規化する', () => {
  expect(draftSchema.parse({ ...draft, date: '2024-02-29', description: ' 説明 ' })).toEqual({
    title: 'タイトル',
    body: '本文',
    date: '2024-02-29',
    description: '説明',
  });
  expect(JSON.stringify(draftSchema.parse({ ...draft, date: '', description: '  ' }))).toBe(
    JSON.stringify({ title: 'タイトル', body: '本文' }),
  );
  expect(draftSchema.safeParse(draft).success).toBe(true);
});
test('形式違反、存在しない日付、必須の空欄、文字数超過を拒否', () => {
  for (const date of [
    '2026-02-30',
    '2025-02-29',
    '2026-04-31',
    '2026-13-01',
    '2026-2-1',
    '2026-01-01T00:00:00Z',
  ]) {
    expect(draftSchema.safeParse({ ...draft, date }).success).toBe(false);
  }
  for (const [field, max] of Object.entries({ title: 200, description: 500, body: 100000 })) {
    expect(draftSchema.safeParse({ ...draft, [field]: 'x'.repeat(max) }).success).toBe(true);
    expect(draftSchema.safeParse({ ...draft, [field]: 'x'.repeat(max + 1) }).success).toBe(false);
    if (field !== 'description')
      expect(draftSchema.safeParse({ ...draft, [field]: '  ' }).success).toBe(false);
  }
});
test('Asia/Tokyo の午前0時で日付が切り替わる', () => {
  expect(getTokyoDateString(new Date('2026-12-31T14:59:59Z'))).toBe('2026-12-31');
  expect(getTokyoDateString(new Date('2026-12-31T15:00:00Z'))).toBe('2027-01-01');
});
