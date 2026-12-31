import { marked } from 'marked';

export function renderMarkdownToHtml(markdown: string): string {
  return marked.parse(markdown, { gfm: true, breaks: true, async: false });
}
