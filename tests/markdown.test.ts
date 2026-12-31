import { expect, test, describe } from 'bun:test';
import { JSDOM } from 'jsdom';
import { renderMarkdownToHtml } from '../src/shared/markdown';
import { sanitizeNewsHtml } from '../src/worker/sanitize';
import { createPreviewSanitizer } from '../src/client/sanitize';

const { window } = new JSDOM();
const preview = createPreviewSanitizer(window);
for (const [name, clean] of Object.entries({
  Worker: (html: string) => JSDOM.fragment(sanitizeNewsHtml(html)),
  DOMPurify: (html: string) => preview(html)!,
})) {
  describe(name, () => {
    test('GFM の表、取り消し線、改行と許可属性', () => {
      const doc = clean(renderMarkdownToHtml('一行目\n~~二行目~~\n\n|見出し|\n|---|\n|値|'));
      expect(doc.querySelector('p br')).not.toBeNull();
      expect(doc.querySelector('del')?.textContent).toBe('二行目');
      expect(doc.querySelector('table tbody td')?.textContent).toBe('値');
      const safe = clean(
        '<h2 id="heading" title="no">見出し</h2><img src="/ok" alt="画像" loading="lazy" width="20" decoding="async"><table><tr><th scope="col" colspan="2">項目</th></tr></table><ol start="4" type="a"><li>項目</li></ol>',
      );
      expect(safe.querySelector('h2#heading')?.hasAttribute('title')).toBe(false);
      expect(safe.querySelector('img[alt][src][loading][width][decoding]')).not.toBeNull();
      expect(safe.querySelector('th[scope][colspan]')).not.toBeNull();
      expect(safe.querySelector('ol[type][start]')).not.toBeNull();
    });
    test('スクリプト、イベント属性、未許可のタグ・属性を除去', () => {
      const doc = clean(
        '<script>BAD</script><style>BAD</style><video><p id="p" class="c" data-id="x" style="color:red" onclick="BAD">OK</p></video><img onerror="BAD">',
      );
      expect(doc.textContent).toBe('OK');
      expect(
        doc.querySelector('video,script,style,[onclick],[onerror],[id],[class],[style],[data-id]'),
      ).toBeNull();
    });
    test('スキームの制限と相対 URL', () => {
      for (const url of [
        'JaVaScript:alert(1)',
        'java&#x09;script:alert(1)',
        '//other',
        '/\\other',
        'data:image/png;base64,AAAA',
        'tel:123',
        'ftp://host',
      ]) {
        const doc = clean(`<a href="${url}">x</a><img src="${url}">`);
        expect(doc.querySelector('[href],[src]')).toBeNull();
      }
      const doc = clean(
        '<a href="mailto:x@y">mail</a><img src="mailto:x@y"><a href="/news">news</a><img src="https://example.test/img"><a href="http://example.test">link</a>',
      );
      expect(doc.querySelectorAll('a[href]')).toHaveLength(3);
      expect(doc.querySelectorAll('img[src]')).toHaveLength(1);
    });
    test('別タブの rel を補い、それ以外の target は削除', () => {
      const doc = clean('<a target="_blank" rel="nofollow noopener">a</a><a target="_self">b</a>');
      expect(doc.querySelector('a[target="_blank"]')?.getAttribute('rel')).toBe(
        'nofollow noopener noreferrer',
      );
      expect(doc.querySelectorAll('[target]')).toHaveLength(1);
    });
  });
}
