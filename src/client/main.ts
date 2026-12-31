import { renderMarkdownToHtml } from '../shared/markdown';
import { draftSchema, type Session, type Submission } from '../shared/schema';
import { createPreviewSanitizer } from './sanitize';
import { createAutosave, forgetToken, restoreDraft, takeToken } from './storage';
import { setupToolbar } from './toolbar';

let token = takeToken();
// 見出しに同名の id が含まれても、画面操作は元の UI だけを対象にする。
const elements = new Map(
  [...document.querySelectorAll<HTMLElement>('[id]')].map((node) => [node.id, node]),
);
const el = (id: string) => elements.get(id)!;
const form = el('draft') as HTMLFormElement;
const fields = el('fields') as HTMLFieldSetElement;
const send = el('send') as HTMLButtonElement;
const body = el('body') as HTMLTextAreaElement;
const title = el('title') as HTMLInputElement;
const date = el('date') as HTMLInputElement;
const description = el('description') as HTMLTextAreaElement;
const editor = el('editor');
const error = el('error');
const sanitize = createPreviewSanitizer(window);

function read() {
  return { title: title.value, date: date.value, description: description.value, body: body.value };
}
const autosave = createAutosave(read, el('saved'));
function discardToken() {
  forgetToken();
  token = '';
}

function showProblem(message: string, auth: boolean) {
  if (auth) discardToken();
  el('badge').textContent = '!';
  el('status-title').textContent = auth ? 'リンクを利用できません' : '接続を確認してください';
  el('message').textContent =
    message + (auth ? '\nDiscord Bot から新しいリンクを取得してください。' : '');
  el('retry').hidden = auth;
}

function setMode(mode: string) {
  editor.dataset.mode = mode;
  for (const button of document.querySelectorAll<HTMLButtonElement>('#views button')) {
    button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  }
}

function showError(message: string) {
  error.textContent = message;
  error.hidden = false;
  error.scrollIntoView({ block: 'nearest' });
}

function openEditor(session: Session) {
  el('status').hidden = true;
  el('account').hidden = editor.hidden = false;
  el('name').textContent = session.user.name;
  function tick() {
    const remaining = Math.max(0, session.exp - Math.floor(Date.now() / 1000));
    el('expiry').textContent = remaining
      ? `残り ${Math.floor(remaining / 60)}分${String(remaining % 60).padStart(2, '0')}秒`
      : '有効期限切れ';
    el('expiry').classList.toggle('warning', remaining < 300);
    if (!remaining) {
      window.clearInterval(clock);
      discardToken();
      send.disabled = true;
      showError(
        '有効期限が切れました。Discord Bot で新しいリンクを取得し、このブラウザで開いてください。',
      );
    }
  }
  const clock = window.setInterval(tick, 1000);
  tick();
  const narrow = matchMedia('(max-width:900px)');
  setMode(narrow.matches ? 'edit' : 'split');
  for (const button of document.querySelectorAll<HTMLButtonElement>('#views button')) {
    button.addEventListener('click', () => setMode(button.dataset.mode!));
  }
  setupToolbar(el('toolbar'), body);
  const saved = restoreDraft();
  if (saved) {
    title.value = saved.title;
    description.value = saved.description;
    date.value = saved.date;
    body.value = saved.body;
    autosave.showTime(saved.updatedAt);
  }

  function preview() {
    const day = date.value || session.defaultDate;
    el('article-date').setAttribute('datetime', day);
    el('article-date').textContent = day.replaceAll('-', '.');
    el('article-title').textContent = title.value.trim() || '記事タイトル';
    el('count').textContent = body.value.length.toLocaleString('ja-JP') + ' 文字';
    el('article-body').replaceChildren(sanitize(renderMarkdownToHtml(body.value.trim())) ?? '');
  }
  preview();
  form.addEventListener('input', () => {
    autosave.schedule();
    if (token) error.hidden = true;
    preview();
  });
  el('reset-date').addEventListener('click', () => {
    date.value = '';
    date.dispatchEvent(new Event('input', { bubbles: true }));
  });
  el('clear').addEventListener('click', () => {
    if (!confirm('入力内容と、この端末に保存した下書きをクリアしますか？')) return;
    autosave.clear();
    form.reset();
    preview();
    title.focus();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (send.disabled || !token) return;
    const parsed = draftSchema.safeParse(read());
    if (!parsed.success || date.validity.badInput) {
      if (editor.dataset.mode === 'preview') setMode('edit');
      const issue = parsed.success ? undefined : parsed.error.issues[0];
      el(String(issue?.path[0] ?? 'date')).focus();
      showError(issue?.message ?? '正しい公開日を指定してください。');
      return;
    }
    if (
      !confirm(
        `「${parsed.data.title}」を下書きとして送信しますか？\n送信するとワンタイムリンクは使用済みになります。記事はまだ公開されません。`,
      )
    )
      return;
    autosave.flush();
    error.hidden = true;
    send.disabled = fields.disabled = true;
    const clear = el('clear') as HTMLButtonElement;
    clear.disabled = true;
    el('send-label').textContent = '送信中…';
    try {
      const response = await fetch('/api/submit', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed.data),
      });
      if (!response.ok) {
        const failure = (await response.json().catch(() => null)) as {
          message?: string;
          fields?: Record<string, string[]>;
        } | null;
        const message = failure?.message ?? '送信に失敗しました。時間をおいて再度お試しください。';
        if (response.status === 401 || response.status === 409) {
          discardToken();
          window.clearInterval(clock);
          el('expiry').textContent = 'リンク無効';
          showError(
            message + ' Discord Bot で新しいリンクを取得し、このブラウザで開いてください。',
          );
        } else {
          showError(
            Object.values(failure?.fields ?? {})
              .flat()
              .join('\n') || message,
          );
        }
        return;
      }
      const result = (await response.json()) as Submission;
      window.clearInterval(clock);
      discardToken();
      el('cleanup').hidden = autosave.clear();
      el('result-title').textContent = result.title;
      el('result-date').textContent = result.date;
      el('result-id').textContent = result.id;
      el('notice').textContent = result.webhookNotified
        ? 'Discord で管理者に通知しました。'
        : '管理者に通知できませんでした。下書き ID を添えて管理者に直接ご連絡ください。';
      el('notice').classList.toggle('warning', !result.webhookNotified);
      editor.hidden = el('account').hidden = true;
      el('success').hidden = false;
    } catch {
      showError('送信結果を確認できませんでした。通信環境と送信状況を確認してください。');
    } finally {
      fields.disabled = clear.disabled = false;
      send.disabled = !token;
      el('send-label').textContent = '下書きを送信';
    }
  });
}

async function start() {
  el('retry').addEventListener('click', () => location.reload());
  if (!token) return showProblem('トークンがありません。', true);
  let session: Session;
  try {
    const response = await fetch('/api/session', { headers: { Authorization: 'Bearer ' + token } });
    if (!response.ok) {
      const failure = (await response.json().catch(() => null)) as { message?: string } | null;
      return showProblem(
        failure?.message ?? 'リンクを確認できませんでした。',
        response.status === 401 || response.status === 409,
      );
    }
    session = (await response.json()) as Session;
  } catch {
    return showProblem('サーバーに接続できませんでした。', false);
  }
  openEditor(session);
}
void start();
