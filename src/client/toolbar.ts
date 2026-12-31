type Tool = {
  label: string;
  icon: string;
  sample: string;
  before?: string;
  after?: string;
  block?: boolean;
  line?: (i: number) => string;
  shortcut?: string;
};
const tools: Tool[] = [
  { label: '見出し2', icon: 'H2', sample: '見出し', line: () => '## ' },
  { label: '見出し3', icon: 'H3', sample: '見出し', line: () => '### ' },
  { label: '太字', icon: '𝐁', sample: '太字', before: '**', shortcut: 'b' },
  { label: '斜体', icon: '𝐼', sample: '斜体', before: '*', shortcut: 'i' },
  { label: '取り消し線', icon: 'S̶', sample: '取り消し線', before: '~~' },
  {
    label: 'リンク',
    icon: '<path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2"/>',
    sample: 'リンク',
    before: '[',
    after: '](https://)',
    shortcut: 'k',
  },
  {
    label: '画像',
    icon: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m4 18 4-4 3 3 5-6 5 6"/>',
    sample: '代替テキスト',
    before: '![',
    after: '](https://)',
  },
  {
    label: '引用',
    icon: '<path d="M5 5v14M10 7h10m-10 5h7m-7 5h9"/>',
    sample: '引用',
    line: () => '> ',
  },
  {
    label: '箇条書き',
    icon: '<path d="M4 6h1M4 12h1M4 18h1M9 6h12M9 12h12M9 18h12"/>',
    sample: '項目',
    line: () => '- ',
  },
  {
    label: '番号付きリスト',
    icon: '<path d="M3 4h1v5m-2 5c0-2 4-2 4 0l-4 5h4M10 6h11M10 12h11M10 18h11"/>',
    sample: '項目',
    line: (i) => i + 1 + '. ',
  },
  { label: 'インラインコード', icon: '‹/›', sample: 'code', before: '`' },
  {
    label: 'コードブロック',
    icon: '{ }',
    sample: 'code',
    block: true,
    before: '```\n',
    after: '\n```',
  },
  { label: '区切り線', icon: '―', sample: '', block: true, after: '---\n\n' },
  {
    label: '表',
    icon: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M12 4v16"/>',
    block: true,
    before: '| ',
    sample: '列1',
    after: ' | 列2 |\n| --- | --- |\n| 値1 | 値2 |',
  },
];

function insert(area: HTMLTextAreaElement, tool: Tool) {
  const { selectionStart: start, selectionEnd: end, value } = area;
  let content = value.slice(start, end) || tool.sample;
  let before = tool.before ?? '';
  let after = tool.after ?? before;
  const left = value.slice(0, start);
  const right = value.slice(end);
  if (tool.line) {
    const prefix = tool.line;
    before = prefix(0);
    content = content
      .split('\n')
      .map((line, i) => (i ? prefix(i) + line : line))
      .join('\n');
  }
  if (tool.line || tool.block) {
    const gap = tool.block ? '\n\n' : '\n';
    if (left) before = gap.slice(left.match(/\n*$/)?.[0].length) + before;
    if (right && !after.endsWith('\n')) after += gap.slice(right.match(/^\n*/)?.[0].length);
  }
  area.focus();
  area.setRangeText(before + content + after, start, end, 'end');
  const from = start + before.length;
  if (!tool.sample)
    area.setSelectionRange(
      from + content.length + after.length,
      from + content.length + after.length,
    );
  else if (end > start && after === '](https://)')
    area.setSelectionRange(from + content.length + 2, from + content.length + 10);
  else area.setSelectionRange(from, from + content.length);
  area.dispatchEvent(new Event('input', { bubbles: true }));
}

export function setupToolbar(container: HTMLElement, area: HTMLTextAreaElement) {
  for (const tool of tools) {
    const button = document.createElement('button');
    button.type = 'button';
    button.title =
      tool.label + (tool.shortcut ? ' (Ctrl/⌘+' + tool.shortcut.toUpperCase() + ')' : '');
    button.setAttribute('aria-label', tool.label);
    if (tool.icon.startsWith('<'))
      button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24">' + tool.icon + '</svg>';
    else button.textContent = tool.icon;
    button.addEventListener('mousedown', (e) => e.preventDefault());
    button.addEventListener('click', () => insert(area, tool));
    container.appendChild(button);
  }
  area.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.isComposing) return;
    const tool = tools.find((t) => t.shortcut === e.key.toLowerCase());
    if (tool) {
      e.preventDefault();
      insert(area, tool);
    }
  });
}
