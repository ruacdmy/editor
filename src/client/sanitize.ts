import createDOMPurify, { type WindowLike } from 'dompurify';
import { naughtyHref } from 'launder';
import { newsHtmlSanitizeOptions as policy } from '../shared/html-policy';

export function createPreviewSanitizer(root: WindowLike) {
  const purifier = createDOMPurify(root);
  const attributes: Record<string, string[]> = policy.allowedAttributes;
  purifier.addHook('uponSanitizeAttribute', (node, data) => {
    const tag = node.localName;
    if (!attributes[tag]?.includes(data.attrName)) {
      data.keepAttr = false;
    } else if (data.attrName === 'src' || data.attrName === 'href') {
      // sanitize-html と同じ URL 判定を使い、DOMPurify が画像に許す data: も除外。
      data.keepAttr = !naughtyHref(data.attrValue, {
        allowedSchemes: tag === 'img' ? policy.allowedSchemesByTag.img : policy.allowedSchemes,
        allowProtocolRelative: policy.allowProtocolRelative,
      });
    }
  });
  purifier.addHook('afterSanitizeAttributes', (node) => {
    if (node.localName !== 'a') return;
    const { attribs } = policy.transformTags.a('a', {
      target: node.getAttribute('target') ?? '',
      rel: node.getAttribute('rel') ?? '',
    });
    if (attribs.target) node.setAttribute('rel', attribs.rel!);
    else node.removeAttribute('target');
  });
  return (html: string) =>
    purifier.sanitize(html, {
      ALLOWED_TAGS: policy.allowedTags,
      ALLOWED_ATTR: Object.values(attributes).flat(),
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false,
      // 許可外の通常要素は子を残し、非テキスト要素・外部名前空間の内容を破棄する。
      FORBID_CONTENTS: [
        'script',
        'style',
        'textarea',
        'option',
        'xmp',
        'svg',
        'math',
        'template',
        'head',
        'iframe',
        'noscript',
        'noembed',
        'noframes',
        'plaintext',
        'title',
        'selectedcontent',
      ],
      RETURN_DOM_FRAGMENT: true,
    });
}
