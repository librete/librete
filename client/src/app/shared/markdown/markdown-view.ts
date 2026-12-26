import {
  Component,
  ElementRef,
  ViewEncapsulation,
  effect,
  inject,
  input,
  output,
} from '@angular/core';

import { renderMarkdown, taskLines } from './markdown';

/**
 * Note text rendered as Markdown. Checklist boxes can be tapped: `taskToggle` emits the index of
 * the item (see `toggleTask`). Links open outside the app.
 */
@Component({
  selector: 'app-markdown',
  // The rendered HTML is not part of the template, so styles cannot be encapsulated.
  encapsulation: ViewEncapsulation.None,
  styles: `
    app-markdown {
      display: block;
      line-height: 1.6;
      overflow-wrap: anywhere;
    }
    app-markdown :is(h1, h2, h3, h4) {
      margin: 0.8em 0 0.4em;
      font-size: 1.15em;
    }
    app-markdown p {
      margin: 0.5em 0;
    }
    app-markdown ul,
    app-markdown ol {
      padding-left: 1.4em;
    }
    app-markdown li:has(> .task-checkbox),
    app-markdown li:has(> p > .task-checkbox) {
      list-style: none;
      margin-left: -1.4em;
    }
    app-markdown .task-checkbox {
      width: 1.1em;
      height: 1.1em;
      margin: 0 0.4em 0 0;
      vertical-align: -0.15em;
      accent-color: var(--ion-color-primary);
    }
    app-markdown pre {
      overflow-x: auto;
      padding: 8px;
      border-radius: var(--app-radius-s);
      background: var(--ion-color-light);
    }
    app-markdown blockquote {
      margin: 0.5em 0;
      padding-left: 0.8em;
      border-left: 3px solid var(--app-line);
      color: var(--ion-color-medium-shade);
    }
    app-markdown table {
      border-collapse: collapse;
    }
    app-markdown th,
    app-markdown td {
      padding: 2px 8px;
      border: 1px solid var(--app-line);
    }
    app-markdown img {
      max-width: 100%;
    }
  `,
  template: '',
  host: { '(change)': 'onChange($event)' },
})
export class MarkdownView {
  readonly text = input('');
  /** Ticking boxes is allowed (detail page; not the editor preview). */
  readonly interactive = input(true);
  readonly taskToggle = output<number>();

  private readonly element = inject(ElementRef).nativeElement as HTMLElement;

  constructor() {
    effect(() => {
      const text = this.text() ?? '';
      // Sanitised by DOMPurify in renderMarkdown.
      this.element.innerHTML = renderMarkdown(text);
      const boxes = [...this.element.querySelectorAll<HTMLInputElement>('input.task-checkbox')];
      // Only when every box maps to a line of the text can a tap rewrite that line.
      const mapped = this.interactive() && boxes.length === taskLines(text).length;
      for (const box of boxes) {
        box.disabled = !mapped;
        const label = box.closest('li')?.textContent?.trim();
        if (label) box.setAttribute('aria-label', label);
      }
    });
  }

  protected onChange(event: Event) {
    const target = event.target as HTMLElement;
    if (target instanceof HTMLInputElement && target.classList.contains('task-checkbox')) {
      this.taskToggle.emit(Number(target.dataset['task']));
    }
  }
}
