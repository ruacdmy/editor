import sanitizeHtml from 'sanitize-html';
import { newsHtmlSanitizeOptions } from '../shared/html-policy';

export function sanitizeNewsHtml(html: string): string {
  return sanitizeHtml(html, newsHtmlSanitizeOptions);
}
