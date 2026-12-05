import { describe, expect, it } from 'vitest';

import { applyFormat, renderMarkdown, taskLines, taskProgress, toggleTask } from './markdown';

function dom(text: string): HTMLElement {
  const element = document.createElement('div');
  element.innerHTML = renderMarkdown(text);
  return element;
}

describe('renderMarkdown', () => {
  it('renders GitHub-flavoured Markdown', () => {
    const element = dom(
      '# Title\n\n**bold** _it_ ~~old~~\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |',
    );
    expect(element.querySelector('h1')?.textContent).toBe('Title');
    expect(element.querySelector('strong')?.textContent).toBe('bold');
    expect(element.querySelector('em')?.textContent).toBe('it');
    expect(element.querySelector('del')?.textContent).toBe('old');
    expect(element.querySelectorAll('ul li')).toHaveLength(2);
    expect(element.querySelector('table td')?.textContent).toBe('1');
  });

  it('keeps line breaks', () => {
    expect(dom('a\nb').querySelector('br')).not.toBeNull();
  });

  it('opens links outside the app', () => {
    const link = dom('[site](https://librete.eu) and https://example.com').querySelectorAll('a');
    expect(link).toHaveLength(2);
    for (const a of link) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    }
  });

  it('renders numbered tappable checkboxes', () => {
    const boxes =
      dom('- [ ] milk\n- [x] eggs').querySelectorAll<HTMLInputElement>('input.task-checkbox');
    expect([...boxes].map((box) => [box.dataset['task'], box.checked, box.disabled])).toEqual([
      ['0', false, false],
      ['1', true, false],
    ]);
  });

  it.each([
    '<script>alert(1)</script>',
    '<img src=x onerror="alert(1)">',
    '<svg onload=alert(1)></svg>',
    '<iframe src="https://evil.example"></iframe>',
    '<a href="javascript:alert(1)">x</a>',
    '[x](javascript:alert(1))',
    '[x](JaVaScRiPt:alert(1))',
    '[x](  javascript:alert(1))',
    '[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)',
    '![x](javascript:alert(1))',
    '<div style="background:url(javascript:alert(1))">x</div>',
    '<form action="https://evil.example"><input name=a></form>',
    '[x](vbscript:msgbox(1))',
    '`<script>`\n\n```\n<script>alert(1)</script>\n```',
    '<details open ontoggle=alert(1)>',
  ])('neutralises %s', (payload) => {
    const element = dom(payload);
    expect(element.querySelector('script, iframe, svg, form, object, embed, style')).toBeNull();
    for (const node of element.querySelectorAll('*')) {
      for (const attribute of node.attributes) {
        expect(attribute.name).not.toMatch(/^on/i);
        expect(attribute.name).not.toBe('style');
        expect(attribute.value).not.toMatch(/^\s*(javascript|vbscript|data):/i);
      }
    }
  });

  it('shows raw HTML as text', () => {
    const element = dom('<b>bold</b> <script>alert(1)</script>');
    expect(element.querySelector('b')).toBeNull();
    expect(element.textContent).toContain('<b>bold</b>');
    expect(element.textContent).toContain('<script>alert(1)</script>');
  });
});

describe('checklists', () => {
  const text = [
    '# Shopping',
    '- [ ] milk',
    '- [x] eggs',
    '```',
    '- [ ] not a task (code)',
    '```',
    '* [ ] bread',
    '1. [X] numbered',
    '  - [ ] nested',
    '> - [ ] quoted',
    '- [] not a task',
    '-[ ] not a task',
  ].join('\n');

  it('finds the checklist lines outside code blocks', () => {
    expect(taskLines(text)).toEqual([1, 2, 6, 7, 8, 9]);
  });

  it('maps every rendered checkbox to a line', () => {
    expect(dom(text).querySelectorAll('input.task-checkbox')).toHaveLength(taskLines(text).length);
  });

  it('toggles exactly one line', () => {
    const lines = text.split('\n');
    const ticked = toggleTask(text, 0).split('\n');
    expect(ticked[1]).toBe('- [x] milk');
    expect(ticked.filter((line, i) => line !== lines[i])).toHaveLength(1);
    expect(toggleTask(text, 1).split('\n')[2]).toBe('- [ ] eggs');
    expect(toggleTask(text, 3).split('\n')[7]).toBe('1. [ ] numbered');
    expect(toggleTask(text, 4).split('\n')[8]).toBe('  - [x] nested');
    expect(toggleTask(toggleTask(text, 2), 2)).toBe(text);
  });

  it('ignores an unknown index', () => {
    expect(toggleTask(text, 99)).toBe(text);
  });

  it('keeps CRLF line endings', () => {
    expect(toggleTask('- [ ] a\r\n- [ ] b\r\n', 1)).toBe('- [ ] a\r\n- [x] b\r\n');
  });

  it('counts done items', () => {
    expect(taskProgress(text)).toEqual({ done: 2, total: 6 });
  });
});

describe('applyFormat', () => {
  it.each([
    ['bold', 'make it big', 8, 11, 'make it **big**', 10, 13],
    ['bold', 'x ', 2, 2, 'x **bold**', 4, 8],
    ['italic', 'so nice', 3, 7, 'so _nice_', 4, 8],
    ['link', 'see site', 4, 8, 'see [site](https://)', 11, 19],
    ['heading', 'title\nbody', 2, 2, '## title\nbody', 8, 8],
    ['heading', '## title', 0, 0, 'title', 5, 5],
    ['heading', '', 0, 0, '## Heading', 3, 10],
    ['bullet', 'a\nb\nc', 0, 3, '- a\n- b\nc', 7, 7],
    ['checklist', 'milk\neggs', 0, 9, '- [ ] milk\n- [ ] eggs', 21, 21],
    ['checklist', 'list:\n', 6, 6, 'list:\n- [ ] ', 12, 12],
  ] as const)('%s on %j', (format, value, start, end, expected, selStart, selEnd) => {
    const placeholder = format === 'heading' ? 'Heading' : 'bold';
    expect(applyFormat(value, start, end, format, placeholder)).toEqual({
      value: expected,
      start: selStart,
      end: selEnd,
    });
  });
});
