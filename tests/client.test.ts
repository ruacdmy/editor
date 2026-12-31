import { expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';

const html = await Bun.file('src/client/index.html').text();
const bundle = await Bun.build({
  entrypoints: ['src/client/main.ts'],
  format: 'iife',
  target: 'browser',
});
const script = await bundle.outputs[0]!.text();
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function loadEditor(status = 200) {
  const { window } = new JSDOM(html, {
    url: 'https://editor.test/?a=1&token=only-in-session#hash',
    runScripts: 'outside-only',
  });
  const requests: RequestInit[] = [];
  const stored = {
    title: '再開',
    body: 'テスト',
    date: '',
    description: '',
    updatedAt: Date.now(),
  };
  window.localStorage.setItem('ruacdmy.news.draft', JSON.stringify(stored));
  window.HTMLElement.prototype.scrollIntoView = () => {};
  Object.assign(window, {
    confirm: () => true,
    matchMedia: () => ({ matches: false }),
    fetch: async (path: string, init: RequestInit) => {
      requests.push(init);
      if (status !== 200) return Response.json({ message: '使用済みです。' }, { status });
      if (path === '/api/session')
        return Response.json({
          user: { sub: '123', name: '投稿者' },
          exp: Math.floor(Date.now() / 1000) + 60,
          defaultDate: '2026-01-01',
          jti: 'test',
        });
      if (requests.length === 2)
        return Response.json({ message: '送信に失敗しました。' }, { status: 502 });
      return Response.json(
        { id: 'news001', title: '再開', date: '2026-01-01', webhookNotified: false },
        { status: 201 },
      );
    },
  });
  window.eval(script);
  await settle();
  const find = (id: string) => window.document.getElementById(id)!;
  return { window, requests, find };
}
test('URL からトークンだけを除去、下書き復元・装飾・再送・保存削除', async () => {
  const { window, requests, find } = await loadEditor();
  try {
    expect(window.location.href).toBe('https://editor.test/?a=1#hash');
    expect(window.sessionStorage.getItem('ruacdmy.news.token')).toBe('only-in-session');
    expect(requests[0]?.headers).toEqual({ Authorization: 'Bearer only-in-session' });
    expect(find('editor').hidden).toBe(false);
    expect(find('article-date').textContent).toBe('2026.01.01');
    expect(find('article-title').textContent).toBe('再開');
    expect(find('toolbar').childElementCount).toBe(14);
    const body = find('body') as HTMLTextAreaElement;
    body.select();
    body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'b', ctrlKey: true }));
    expect(body.value).toBe('**テスト**');
    expect(body.value.slice(body.selectionStart, body.selectionEnd)).toBe('テスト');
    expect(find('article-body').querySelector('strong')?.textContent).toBe('テスト');
    find('send').click();
    find('send').click();
    await settle();
    expect(requests).toHaveLength(2);
    expect(find('error').textContent).toContain('失敗');
    const stored = window.localStorage.getItem('ruacdmy.news.draft')!;
    expect(stored).not.toContain('only-in-session');
    expect(JSON.parse(stored).body).toBe(body.value);
    find('send').click();
    await settle();
    expect(find('success').hidden).toBe(false);
    expect(find('result-id').textContent).toBe('news001');
    expect(find('notice').textContent).toContain('直接ご連絡');
    expect(window.sessionStorage.length).toBe(0);
    expect(window.localStorage.length).toBe(0);
  } finally {
    window.close();
  }
});
test('使用済みリンクではトークンだけを破棄する', async () => {
  const { window, find } = await loadEditor(409);
  try {
    expect(find('editor').hidden).toBe(true);
    expect(find('message').textContent).toContain('使用済み');
    expect(window.sessionStorage.length).toBe(0);
    expect(window.localStorage.length).toBe(1);
  } finally {
    window.close();
  }
});
