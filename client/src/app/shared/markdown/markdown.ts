import DOMPurify from 'dompurify';
import { Marked } from 'marked';

/**
 * Notes are plain text with GitHub-flavoured Markdown. This module (with marked and
 * DOMPurify) is loaded only by the note pages.
 */

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  );

let checkbox = 0;
const marked = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    // No raw HTML in notes: it is shown as text.
    html: ({ text }) => escapeHtml(text),
    // Tappable checkboxes, numbered in document order.
    checkbox: ({ checked }) =>
      `<input type="checkbox" class="task-checkbox" data-task="${checkbox++}"${checked ? ' checked=""' : ''}> `,
  },
});

const purify = DOMPurify();
purify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A' && node.hasAttribute('href')) {
    // Links open outside the app.
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

/** Note text as sanitised HTML (scripts, event handlers and `javascript:` links removed). */
export function renderMarkdown(text: string): string {
  checkbox = 0;
  const html = marked.parse(text ?? '', { async: false }) as string;
  return purify.sanitize(html, {
    FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select', 'iframe', 'object', 'embed'],
    FORBID_ATTR: ['style'],
    ADD_ATTR: ['target'],
  });
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const TASK = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\](?:\s|$))/;

/** Line numbers (0-based) of the checklist items, in document order (code blocks skipped). */
export function taskLines(text: string): number[] {
  const lines: number[] = [];
  let fence: string | null = null;
  text.split('\n').forEach((line, index) => {
    const marker = FENCE.exec(line);
    if (marker) {
      if (!fence) fence = marker[1][0];
      else if (marker[1][0] === fence) fence = null;
      return;
    }
    if (!fence && TASK.test(line)) lines.push(index);
  });
  return lines;
}

/** Ticks or unticks the `index`-th checklist item; only that line changes. */
export function toggleTask(text: string, index: number): string {
  const line = taskLines(text)[index];
  if (line === undefined) return text;
  const lines = text.split('\n');
  lines[line] = lines[line].replace(
    TASK,
    (_all, before: string, mark: string, after: string) =>
      `${before}${mark === ' ' ? 'x' : ' '}${after}`,
  );
  return lines.join('\n');
}

/** Done and total checklist items. */
export function taskProgress(text: string): { done: number; total: number } {
  const lines = text.split('\n');
  const tasks = taskLines(text);
  return {
    done: tasks.filter((line) => TASK.exec(lines[line])![2] !== ' ').length,
    total: tasks.length,
  };
}

export type Format = 'bold' | 'italic' | 'heading' | 'bullet' | 'checklist' | 'link';

export interface Edit {
  value: string;
  /** Selection after the change. */
  start: number;
  end: number;
}

/**
 * Applies a toolbar format to the selection [start, end) of a textarea value: wraps it
 * (bold, italic, link) or prefixes its lines (heading, list, checklist). `placeholder` is
 * inserted (and selected) when nothing is selected.
 */
export function applyFormat(
  value: string,
  start: number,
  end: number,
  format: Format,
  placeholder: string,
): Edit {
  const selected = value.slice(start, end) || placeholder;
  const wrap = (
    before: string,
    after: string,
    select: [number, number] = [0, selected.length],
  ) => ({
    value: value.slice(0, start) + before + selected + after + value.slice(end),
    start: start + before.length + select[0],
    end: start + before.length + select[1],
  });
  switch (format) {
    case 'bold':
      return wrap('**', '**');
    case 'italic':
      return wrap('_', '_');
    case 'link': {
      // Select the URL to type over.
      const url = 'https://';
      const edit = wrap('[', `](${url})`);
      return { ...edit, start: edit.end + 2, end: edit.end + 2 + url.length };
    }
    default: {
      const prefix = format === 'heading' ? '## ' : format === 'bullet' ? '- ' : '- [ ] ';
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const nextBreak = value.indexOf('\n', Math.max(end - 1, start));
      const lineEnd = nextBreak === -1 ? value.length : nextBreak;
      const block = value.slice(lineStart, lineEnd);
      if (!block && format === 'heading') {
        // An empty line: insert a heading placeholder and select it.
        return {
          value: value.slice(0, lineStart) + prefix + placeholder + value.slice(lineEnd),
          start: lineStart + prefix.length,
          end: lineStart + prefix.length + placeholder.length,
        };
      }
      // Toggle the prefix on every selected line.
      const text = block
        .split('\n')
        .map((line) => (line.startsWith(prefix) ? line.slice(prefix.length) : prefix + line))
        .join('\n');
      return {
        value: value.slice(0, lineStart) + text + value.slice(lineEnd),
        start: lineStart + text.length,
        end: lineStart + text.length,
      };
    }
  }
}
