import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonButton } from '@ionic/angular/ion-button';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { IonTextarea } from '@ionic/angular/ion-textarea';
import { TranslatePipe } from '@ngx-translate/core';

import { TasksStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';

const MAX_NAME_LENGTH = 254;

/** One name per line, without the bullets and checkboxes of a pasted list. */
export function taskNames(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]\s+)?(?:\[[ xX]?\]\s+)?/, '').trim())
    .filter(Boolean);
}

/**
 * The last row of a list of tasks: type a name, press Enter, type the next one. Names are
 * taken literally (unlike in `QuickAdd`), so that a shopping list needs no preview. Typing
 * doesn't wait for the server: names are sent one by one, in order, and shown meanwhile.
 */
@Component({
  selector: 'app-quick-list',
  imports: [
    IonButton,
    IonIcon,
    IonItem,
    IonLabel,
    IonRouterLink,
    IonTextarea,
    RouterLink,
    TranslatePipe,
  ],
  styles: `
    :host {
      display: block;
    }
    .waiting {
      --padding-start: 0;
      --inner-padding-end: 0;
      opacity: 0.5;
    }
    /* One line high until there are more; more specific than Ionic's outlined field. */
    ion-textarea.textarea-fill-outline {
      min-height: 56px;
      margin-top: 8px;
    }
    .details {
      --padding-start: 4px;
      --padding-end: 4px;
      margin: 4px 0 0;
    }
    .hint {
      margin: 4px 4px 0;
      font-size: 0.8125rem;
      color: var(--ion-color-medium);
    }
  `,
  template: `
    @for (name of queue(); track $index) {
      <ion-item class="waiting" lines="none">
        <ion-icon slot="start" name="ellipse-outline" aria-hidden="true" />
        <ion-label>{{ name }}</ion-label>
      </ion-item>
    }
    <ion-textarea
      #field
      fill="outline"
      enterkeyhint="enter"
      autocapitalize="sentences"
      [autoGrow]="true"
      [rows]="1"
      [attr.aria-label]="label() | translate"
      [placeholder]="label() | translate"
      (ionFocus)="focused.set(true)"
      (ionBlur)="focused.set(false)"
      (ionInput)="text.set($any($event).detail.value ?? '')"
      (keydown.enter)="enter($event)"
    >
      @if (text().trim()) {
        <!-- Keeping the focus in the field keeps the phone's keyboard open. -->
        <ion-button
          slot="end"
          fill="clear"
          [attr.aria-label]="'common.add' | translate"
          (mousedown)="$event.preventDefault()"
          (click)="add()"
        >
          <ion-icon slot="icon-only" name="add" aria-hidden="true" />
        </ion-button>
      }
    </ion-textarea>
    <!-- Above the hint, which goes away (and would move the link) when this is tapped. -->
    <ion-button
      class="details"
      fill="clear"
      size="small"
      [routerLink]="['/tasks/new']"
      [queryParams]="{ parent: parent(), category: category() }"
    >
      {{ 'tasks.quickList.details' | translate }}
    </ion-button>
    @if (focused()) {
      <p class="hint">{{ 'tasks.quickList.hint' | translate }}</p>
    }
  `,
})
export class QuickList {
  readonly category = input.required<number>();
  /** The task the new ones are part of. */
  readonly parent = input<number | null>(null);

  private readonly tasks = inject(TasksStore);
  private readonly ui = inject(UiService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly label = computed(() =>
    this.parent() === null ? 'tasks.quickList.task' : 'tasks.quickList.subtask',
  );
  private readonly field = viewChild('field', { read: ElementRef<HTMLIonTextareaElement> });
  /** What is in the field; change it with `setText`. */
  protected readonly text = signal('');
  protected readonly focused = signal(false);
  /** Names that are still to be saved. */
  protected readonly queue = signal<string[]>([]);
  private saving = false;

  /** Puts the cursor in the field (and opens the phone's keyboard). */
  async focus() {
    await this.field()?.nativeElement.setFocus();
  }

  /** Enter adds, Shift+Enter starts a new line. */
  protected enter(event: Event) {
    if ((event as KeyboardEvent).shiftKey || (event as KeyboardEvent).isComposing) return;
    event.preventDefault();
    void this.add();
  }

  async add() {
    const names = taskNames(this.text());
    // Checked here because offline the server would refuse it only later.
    if (names.some((name) => name.length > MAX_NAME_LENGTH)) {
      await this.ui.toast('forms.errors.maxLength', { length: MAX_NAME_LENGTH }, 'danger');
      return;
    }
    this.setText('');
    if (!names.length) return;
    this.queue.update((queue) => [...queue, ...names]);
    afterNextRender(() => this.host.nativeElement.scrollIntoView?.({ block: 'nearest' }), {
      injector: this.injector,
    });
    await this.save();
  }

  /**
   * Changes the field at once. A `[value]` binding would do it with the next rendering, and
   * the first letters of the next name can be typed before that.
   */
  private setText(text: string) {
    this.text.set(text);
    const field = this.field()?.nativeElement;
    if (field) field.value = text;
  }

  private async save() {
    if (this.saving) return;
    this.saving = true;
    try {
      while (this.queue().length) {
        await this.tasks.create({
          name: this.queue()[0],
          category: this.category(),
          parent: this.parent(),
          start_date: null,
          end_date: null,
          description: '',
          priority: '',
          status: 'active',
        });
        this.queue.update((queue) => queue.slice(1));
      }
    } catch (error) {
      // What wasn't added goes back into the field, before what was typed meanwhile.
      this.setText([...this.queue(), ...(this.text() ? [this.text()] : [])].join('\n'));
      this.queue.set([]);
      await this.ui.error(error);
    } finally {
      this.saving = false;
    }
  }
}
