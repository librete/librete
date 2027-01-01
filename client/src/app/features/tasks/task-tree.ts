import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  NgZone,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonBadge } from '@ionic/angular/ion-badge';
import { IonCheckbox } from '@ionic/angular/ion-checkbox';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { TranslatePipe } from '@ngx-translate/core';

import { Task } from '../../core/models';
import { CategoriesStore, TasksStore, dueDate, isOwn } from '../../core/stores';
import { SyncMarkers } from '../../core/sync-markers.service';
import { UiService } from '../../core/ui.service';
import { CategoryLabel } from '../../shared/category-label';
import { LocalDatePipe } from '../../shared/local-date.pipe';
import { CollapsedTasks } from './collapsed-tasks';
import { isOverdue, priorityColor, toggleTask } from './task-status';
import { Slot, TreeRow, buildRows, positionsAt, previousIn, project, rowsBelow } from './tree';

/** How far a level is indented, and how far to the side a task is dragged to change it. */
const INDENT = 28;
/** Dragging this close to the top or bottom of the page scrolls it. */
const SCROLL_EDGE = 72;
const SCROLL_STEP = 10;

/** What moving a task changes. */
type Move = Pick<Partial<Task>, 'parent' | 'position'>;

interface Drag {
  id: number;
  /** The rows without the dragged one and its subtasks, as they were at the start. */
  others: TreeRow[];
  /** The heights of `others`, and of the dragged row. */
  heights: number[];
  height: number;
  /** Its subtasks, which are not shown meanwhile. */
  carried: ReadonlySet<number>;
  start: Slot;
  slot: Slot;
}

/**
 * Tasks with their subtasks below them, indented. Subtasks can be hidden (remembered, see
 * `CollapsedTasks`). The handle at the end of a row moves the task: up and down, to the
 * right under the task above it, to the left a level up; or with the arrow keys.
 */
@Component({
  selector: 'app-task-tree',
  imports: [
    IonBadge,
    IonCheckbox,
    IonIcon,
    IonItem,
    IonLabel,
    IonRouterLink,
    CategoryLabel,
    LocalDatePipe,
    RouterLink,
    TranslatePipe,
  ],
  host: {
    '[class.dragging]': '!!drag()',
    '[class.animated]': 'animated()',
    '(document:keydown.escape)': 'cancel()',
    // Not on the handle: syncing can replace the row while it is dragged.
    '(document:pointerup)': 'drop($event)',
    '(document:pointercancel)': 'cancel()',
  },
  styles: `
    :host {
      display: block;
    }
    .row {
      display: flex;
      align-items: center;
      padding-inline-start: calc(var(--depth) * ${INDENT}px);
    }
    .row.carried {
      display: none;
    }
    ion-item {
      flex: 1;
      min-width: 0;
      --padding-start: 0;
      --inner-padding-end: 0;
    }
    ion-checkbox {
      margin-inline-end: 16px;
    }
    ion-label {
      white-space: normal;
      overflow-wrap: anywhere;
    }
    .finished .name {
      text-decoration: line-through;
      color: var(--ion-color-medium);
    }
    .meta {
      display: flex;
      flex-wrap: wrap;
      gap: 2px 14px;
      align-items: center;
      margin-top: 2px;
      font-size: 0.8125rem;
    }
    .meta ion-icon {
      vertical-align: -2px;
      margin-inline-end: 3px;
    }
    .overdue {
      color: var(--ion-color-danger);
      font-weight: 500;
    }
    button {
      display: flex;
      flex: none;
      align-items: center;
      justify-content: center;
      min-width: 40px;
      height: 44px;
      padding: 0;
      border: 0;
      border-radius: var(--app-radius-s);
      background: none;
      color: var(--ion-color-medium);
      font: inherit;
      font-size: 0.8125rem;
      cursor: pointer;
    }
    button:focus-visible {
      outline: 2px solid var(--ion-color-primary);
      outline-offset: -2px;
    }
    button ion-icon {
      font-size: 1.125rem;
    }
    .expand ion-icon {
      transition: transform 0.15s;
    }
    .expand[aria-expanded='false'] ion-icon {
      transform: rotate(-90deg);
    }
    .handle {
      cursor: grab;
      /* Otherwise the browser scrolls the page instead. */
      touch-action: none;
      -webkit-touch-callout: none;
      user-select: none;
    }

    :host(.dragging) {
      user-select: none;
    }
    :host(.dragging) .row {
      transition: transform 0.15s;
    }
    .row.dragged {
      position: relative;
      z-index: 1;
      border-radius: var(--app-radius-s);
      background: var(--app-subtle);
      box-shadow: inset 0 0 0 1px var(--app-line);
    }
    .row.dragged ion-item {
      --background: transparent;
    }
    .dragged .handle {
      cursor: grabbing;
    }
    .row.target .name {
      color: var(--ion-color-primary);
    }

    .opening {
      overflow: hidden;
      animation: open 0.18s ease-out;
    }
    .closing {
      overflow: hidden;
      animation: open 0.15s ease-in reverse forwards;
    }
    @keyframes open {
      from {
        max-height: 0;
        opacity: 0;
      }
      to {
        max-height: 64px;
        opacity: 1;
      }
    }
    /* Only after the user did something, not when the page opens. */
    :host(:not(.animated)) :is(.opening, .closing) {
      animation: none;
    }
    @media (prefers-reduced-motion: reduce) {
      .opening,
      .closing {
        animation: none;
      }
      .row,
      .expand ion-icon {
        transition: none !important;
      }
    }
  `,
  template: `
    @for (row of rows(); track row.task.id) {
      <div
        class="row"
        animate.enter="opening"
        animate.leave="closing"
        [attr.data-task]="row.task.id"
        [attr.data-depth]="depthOf(row)"
        [style.--depth]="depthOf(row)"
        [style.transform]="shifts().get(row.task.id)"
        [class.finished]="row.task.status === 'finished'"
        [class.dragged]="drag()?.id === row.task.id"
        [class.carried]="drag()?.carried?.has(row.task.id)"
        [class.target]="drag()?.slot?.parent === row.task.id"
      >
        <ion-item [routerLink]="['/tasks', row.task.id]" button lines="none" [detail]="false">
          <ion-checkbox
            slot="start"
            [checked]="row.task.status === 'finished'"
            [attr.aria-label]="'tasks.toggle' | translate: { name: row.task.name }"
            [disabled]="!categories.canEdit(row.task.category)"
            (click)="toggle(row.task, $event)"
          />
          <ion-label>
            <span class="name">{{ row.task.name }}</span>
            @if (dueDate(row.task) || showCategory()) {
              <p class="meta">
                @if (dueDate(row.task); as due) {
                  <span [class.overdue]="isOverdue(row.task)"
                    ><ion-icon name="time-outline" aria-hidden="true" />{{
                      due | localDate: 'short'
                    }}</span
                  >
                }
                @if (showCategory()) {
                  <app-category-label [id]="row.task.category" />
                }
              </p>
            }
          </ion-label>
          @if (row.task.priority) {
            <ion-badge slot="end" [color]="priorityColor(row.task.priority)">
              {{ 'tasks.priorities.' + row.task.priority | translate }}
            </ion-badge>
          }
          @if (markers.marker('tasks', row.task.id); as marker) {
            <ion-icon
              slot="end"
              class="marker"
              [name]="marker === 'conflict' ? 'warning-outline' : 'cloud-upload-outline'"
              [color]="marker === 'conflict' ? 'warning' : 'medium'"
              [attr.aria-label]="'sync.marker.' + marker | translate"
            />
          }
        </ion-item>
        @if (row.subtasks) {
          <button
            type="button"
            class="expand"
            [attr.aria-expanded]="!row.collapsed"
            [attr.aria-label]="'tasks.tree.subtasksOf' | translate: { name: row.task.name }"
            (click)="setCollapsed([row.task], !row.collapsed)"
          >
            @if (row.collapsed) {
              {{ row.subtasks }}
            }
            <ion-icon name="chevron-down-outline" aria-hidden="true" />
          </button>
        }
        @if (movable() && categories.canEdit(row.task.category)) {
          <button
            type="button"
            class="handle"
            [attr.aria-label]="'tasks.tree.move' | translate: { name: row.task.name }"
            (touchstart)="$event.stopPropagation()"
            (mousedown)="$event.stopPropagation()"
            (pointerdown)="grab(row, $event)"
            (pointermove)="move($event)"
            (contextmenu)="$event.preventDefault()"
            (keydown)="key(row, $event)"
          >
            <ion-icon name="reorder-two-outline" aria-hidden="true" />
          </button>
        }
      </div>
    }
  `,
})
export class TaskTree {
  readonly tasks = input<readonly Task[]>([]);
  /** The task whose subtasks these are, when they are shown on its page. */
  readonly root = input<number | null>(null);
  readonly movable = input(true);
  readonly showCategory = input(false);

  protected readonly store = inject(TasksStore);
  protected readonly categories = inject(CategoriesStore);
  protected readonly markers = inject(SyncMarkers);
  private readonly collapsed = inject(CollapsedTasks);
  private readonly ui = inject(UiService);
  private readonly injector = inject(Injector);
  private readonly zone = inject(NgZone);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly dueDate = dueDate;
  protected readonly isOverdue = isOverdue;
  protected readonly priorityColor = priorityColor;

  /** Moves that are being saved: shown at once, so that the next one needn't wait. */
  private readonly moves = signal<ReadonlyMap<number, Move>>(new Map());
  private saving: Promise<void> = Promise.resolve();
  private readonly current = computed(() => {
    const moves = this.moves();
    return this.tasks().map((task) =>
      moves.has(task.id) ? { ...task, ...moves.get(task.id) } : task,
    );
  });

  protected readonly rows = computed(() =>
    this.collapsed.ready()
      ? buildRows(this.current(), this.store.byId(), (task) => this.collapsed.has(task))
      : [],
  );
  /** Every task, as if nothing was hidden. */
  private readonly allRows = computed(() =>
    buildRows(this.current(), this.store.byId(), () => false),
  );

  /** Tasks of the first level with subtasks: what `foldAll` is about. */
  private readonly parents = computed(() =>
    this.rows().filter((row) => row.depth === 0 && row.subtasks > 0),
  );
  /** Finished tasks don't count unless there is nothing else: they hide their subtasks anyway. */
  private readonly foldableParents = computed(() => {
    const active = this.parents().filter((row) => row.task.status !== 'finished');
    return active.length ? active : this.parents();
  });
  readonly foldable = computed(() => this.parents().length > 0);
  readonly folded = computed(() => this.foldableParents().every((row) => row.collapsed));

  protected readonly animated = signal(false);
  protected readonly drag = signal<Drag | null>(null);
  /** Where the pointer went down; null once it is up again. */
  private pointer: { id: number; x: number; y: number; lastX: number; lastY: number } | null = null;
  private scroller: HTMLElement | null = null;
  private scrolledFrom = 0;
  private frame = 0;

  /** How far the rows are moved out of the way, and the dragged one to its new place. */
  protected readonly shifts = computed(() => {
    const shifts = new Map<number, string>();
    const drag = this.drag();
    if (!drag) return shifts;
    const { others, heights, start, slot } = drag;
    others.forEach((row, index) => {
      if (index >= start.index && index < slot.index) {
        shifts.set(row.task.id, `translateY(${-drag.height}px)`);
      } else if (index < start.index && index >= slot.index) {
        shifts.set(row.task.id, `translateY(${drag.height}px)`);
      }
    });
    const top = (index: number) => heights.slice(0, index).reduce((sum, height) => sum + height, 0);
    shifts.set(drag.id, `translateY(${top(slot.index) - top(start.index)}px)`);
    return shifts;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.cancel());
  }

  /** Hides the subtasks of all tasks of the first level, or shows them again. */
  foldAll(): void {
    const folded = this.folded();
    this.setCollapsed(
      (folded ? this.foldableParents() : this.parents()).map((row) => row.task),
      !folded,
    );
  }

  protected setCollapsed(tasks: readonly Task[], collapsed: boolean): void {
    this.animated.set(true);
    this.collapsed.set(tasks, collapsed);
  }

  protected depthOf(row: TreeRow): number {
    const drag = this.drag();
    return drag?.id === row.task.id ? drag.slot.depth : row.depth;
  }

  protected toggle(task: Task, event: Event): void {
    event.stopPropagation();
    this.animated.set(true);
    void toggleTask(task, this.store, this.ui);
  }

  // Dragging

  protected grab(row: TreeRow, event: PointerEvent): void {
    if (this.drag() || event.button !== 0 || !event.isPrimary) return;
    const drag = this.lift(row);
    if (!drag) return;
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    const { pointerId: id, clientX: x, clientY: y } = event;
    this.pointer = { id, x, y, lastX: x, lastY: y };
    this.drag.set(drag);
    this.scroller = null;
    void this.host.nativeElement
      .closest('ion-content')
      ?.getScrollElement?.()
      .then((scroller) => {
        this.scroller = scroller;
        this.scrolledFrom = scroller.scrollTop;
      });
    // Outside, or the whole page would be checked for changes with every frame.
    this.zone.runOutsideAngular(() => this.autoScroll());
  }

  protected move(event: PointerEvent): void {
    if (this.pointer?.id !== event.pointerId) return;
    this.pointer.lastX = event.clientX;
    this.pointer.lastY = event.clientY;
    this.follow();
  }

  protected drop(event: PointerEvent): void {
    if (this.pointer?.id !== event.pointerId) return;
    if (!this.rows().some((row) => row.task.id === this.drag()?.id)) return this.cancel();
    this.release();
    this.settle();
  }

  protected cancel(): void {
    if (!this.pointer) return;
    this.release();
    this.drag.set(null);
  }

  protected key(row: TreeRow, event: KeyboardEvent): void {
    if (!event.key.startsWith('Arrow')) return;
    event.preventDefault();
    const drag = this.drag() ? null : this.lift(row);
    if (!drag) return;
    const { others, start } = drag;
    let { index, depth } = start;
    if (event.key === 'ArrowRight') {
      depth++;
    } else if (event.key === 'ArrowLeft') {
      depth--;
    } else if (event.key === 'ArrowUp') {
      const previous = previousIn(others, start);
      if (previous) index = others.findIndex((other) => other.task.id === previous.id);
    } else if (others[index]?.depth === depth) {
      index += 1 + rowsBelow(others, index);
    }
    this.drag.set({ ...drag, slot: this.land(drag, index, depth) });
    this.settle();
    // Moving the row in the page takes the focus away.
    afterNextRender(
      () =>
        this.host.nativeElement
          .querySelector<HTMLElement>(`[data-task="${row.task.id}"] .handle`)
          ?.focus(),
      { injector: this.injector },
    );
  }

  /** The state at the start of moving a row, which hides its subtasks. */
  private lift(row: TreeRow): Drag | null {
    const rows = this.rows();
    const index = rows.findIndex((other) => other.task.id === row.task.id);
    if (index < 0) return null;
    const count = 1 + rowsBelow(rows, index);
    const others = [...rows.slice(0, index), ...rows.slice(index + count)];
    const elements = new Map(
      [...this.host.nativeElement.querySelectorAll<HTMLElement>('.row')].map((element) => [
        element.dataset['task'],
        element.offsetHeight,
      ]),
    );
    const height = (other: TreeRow) => elements.get(String(other.task.id)) ?? 0;
    const start = { index, depth: row.depth, parent: row.parent };
    return {
      id: row.task.id,
      others,
      heights: others.map(height),
      height: height(row),
      carried: new Set(rows.slice(index + 1, index + count).map((other) => other.task.id)),
      start,
      slot: start,
    };
  }

  /** Where the dragged row would go from the position of the pointer. */
  private follow(): void {
    const drag = this.drag();
    if (!drag || !this.pointer) return;
    const { x, y, lastX, lastY } = this.pointer;
    const scrolled = this.scroller ? this.scroller.scrollTop - this.scrolledFrom : 0;
    const { heights, start } = drag;
    const moved = lastY - y + scrolled;
    let top = -heights.slice(0, start.index).reduce((sum, height) => sum + height, 0);
    let index = 0;
    while (index < heights.length && moved > top + heights[index] / 2) {
      top += heights[index++];
    }
    const slot = this.land(drag, index, start.depth + Math.trunc((lastX - x) / INDENT));
    if (slot.index !== drag.slot.index || slot.depth !== drag.slot.depth) {
      this.drag.set({ ...drag, slot });
    }
  }

  private land(drag: Drag, index: number, depth: number): Slot {
    return project(drag.others, index, depth, (parent) => this.canNest(drag, parent));
  }

  /** What the server accepts; and an active task would disappear inside a finished one. */
  private canNest(drag: Drag, parent: Task): boolean {
    if (parent.id === drag.start.parent) return true;
    const task = this.store.find(drag.id);
    if (!task || (parent.status === 'finished' && task.status !== 'finished')) return false;
    if (parent.category === task.category) return true;
    return [parent, task].every(({ category }) => {
      const found = this.categories.byId().get(category);
      return !!found && isOwn(found);
    });
  }

  private autoScroll(): void {
    if (!this.pointer) return;
    if (this.scroller) {
      const { top, bottom } = this.scroller.getBoundingClientRect();
      const before = this.scroller.scrollTop;
      if (this.pointer.lastY < top + SCROLL_EDGE) this.scroller.scrollTop -= SCROLL_STEP;
      else if (this.pointer.lastY > bottom - SCROLL_EDGE) this.scroller.scrollTop += SCROLL_STEP;
      if (this.scroller.scrollTop !== before) this.follow();
    }
    this.frame = requestAnimationFrame(() => this.autoScroll());
  }

  private release(): void {
    this.pointer = null;
    cancelAnimationFrame(this.frame);
  }

  /** Puts the row where it was dropped. */
  private settle(): void {
    const drag = this.drag();
    this.drag.set(null);
    if (!drag) return;
    const { id, others, start, slot } = drag;
    const nested = slot.parent !== start.parent;
    if (!nested && slot.index === start.index) return;
    const siblings = this.allRows()
      .filter((row) => row.parent === slot.parent && row.task.id !== id)
      .map((row) => row.task);
    const parent = others.find((row) => row.task.id === slot.parent);
    const previous = previousIn(others, slot);
    // Under a task with hidden subtasks it goes after them.
    const index = parent?.collapsed
      ? siblings.length
      : previous
        ? siblings.findIndex((task) => task.id === previous.id) + 1
        : 0;
    const place = positionsAt(siblings, index);
    for (const { task, position } of place?.moved ?? []) {
      if (this.categories.canEdit(task.category)) this.save(task.id, { position });
    }
    this.save(id, {
      // A task can be shown under another one than its parent; that stays so unless it moved.
      ...(nested ? { parent: slot.parent ?? this.root() } : {}),
      ...(place ? { position: place.position } : {}),
    });
    if (parent?.collapsed) this.collapsed.set([parent.task], false);
  }

  /** One after the other: a task can be moved again before the last move is saved. */
  private save(id: number, move: Move): void {
    move = { ...this.moves().get(id), ...move };
    this.moves.update((moves) => new Map(moves).set(id, move));
    this.saving = this.saving.then(async () => {
      try {
        const { parent } = move;
        // A parent made offline may have got its real id meanwhile.
        const changes = parent ? { ...move, parent: this.store.find(parent)?.id ?? parent } : move;
        await this.store.update(id, changes);
      } catch (error) {
        void this.ui.error(error);
      } finally {
        if (this.moves().get(id) === move) {
          this.moves.update((moves) => new Map([...moves].filter(([moved]) => moved !== id)));
        }
      }
    });
  }
}
