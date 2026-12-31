import { z } from 'zod';

const draftKey = 'ruacdmy.news.draft';
const tokenKey = 'ruacdmy.news.token';
const savedDraft = z.object({
  title: z.string(),
  date: z.string(),
  description: z.string(),
  body: z.string(),
  updatedAt: z.number(),
});
type Fields = Omit<z.infer<typeof savedDraft>, 'updatedAt'>;

export function takeToken() {
  const url = new URL(location.href);
  const incoming = url.searchParams.get('token');
  if (incoming !== null) {
    url.searchParams.delete('token');
    history.replaceState(history.state, '', url);
  }
  try {
    if (incoming === null) return sessionStorage.getItem(tokenKey) ?? '';
    sessionStorage.removeItem(tokenKey);
    if (incoming) sessionStorage.setItem(tokenKey, incoming);
  } catch {
    // ストレージを利用できない場合は今回のページ内だけで保持。
  }
  return incoming ?? '';
}

export function forgetToken() {
  try {
    sessionStorage.removeItem(tokenKey);
  } catch {
    // ストレージが無効。
  }
}

export function restoreDraft() {
  try {
    return savedDraft.parse(JSON.parse(localStorage.getItem(draftKey) ?? 'null'));
  } catch {
    return undefined;
  }
}

export function createAutosave(read: () => Fields, status: HTMLElement) {
  let timer: number | undefined;
  function showTime(timestamp: number) {
    status.textContent =
      new Date(timestamp).toLocaleString('ja-JP', {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }) + ' に端末に保存';
  }
  function cancel() {
    window.clearTimeout(timer);
    timer = undefined;
  }
  function flush() {
    if (timer === undefined) return;
    cancel();
    const updatedAt = Date.now();
    const { title, date, description, body } = read();
    try {
      localStorage.setItem(draftKey, JSON.stringify({ title, date, description, body, updatedAt }));
      showTime(updatedAt);
    } catch {
      status.textContent = '端末に保存できません。本文を控えてください。';
    }
  }
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flush();
  });
  return {
    showTime,
    flush,
    schedule() {
      cancel();
      status.textContent = '保存中…';
      timer = window.setTimeout(flush, 400);
    },
    clear() {
      cancel();
      try {
        localStorage.removeItem(draftKey);
        status.textContent = 'この端末に自動保存';
        return true;
      } catch {
        status.textContent = '端末の下書きを削除できませんでした。';
        return false;
      }
    },
  };
}
