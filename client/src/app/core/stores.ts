import { Injectable, Injector, computed, inject } from '@angular/core';

import { AuthService } from './auth.service';

import {
  CalendarEvent,
  CalendarEventInput,
  Category,
  CategoryInput,
  Note,
  NoteInput,
  Entity,
  Task,
  TaskInput,
  TaskStatus,
} from './models';
import { sameValue } from './merge';
import { OutboxPath, isTemporaryId } from './outbox.service';
import { isoSeconds, occurrences } from './recurrence';
import { EditScope, splitSeries } from './series-edit';
import { ResourceStore } from './resource-store';

type CountField = 'events_count' | 'notes_count' | 'tasks_count';

const DAY = 24 * 60 * 60 * 1000;
/** Device retention (OFFLINE_PLAN decision 1): events from 30 days ago to 90 days ahead. */
export const EVENTS_KEPT_BEFORE_DAYS = 30;
export const EVENTS_KEPT_AFTER_DAYS = 90;
/** Notes updated in the last 90 days, or opened in the last 30 days (at most 200). */
export const NOTES_KEPT_UPDATED_DAYS = 90;
export const NOTES_KEPT_OPENED_DAYS = 30;
export const NOTES_KEPT_OPENED_MAX = 200;

/**
 * A store of items that belong to a category. Keeps the category's item count in the
 * CategoriesStore up to date locally instead of reloading the categories after each change.
 */
@Injectable()
abstract class CategorizedStore<
  T extends Entity & { category: number },
  TInput,
> extends ResourceStore<T, TInput> {
  protected abstract readonly countField: CountField;
  private readonly injector = inject(Injector);

  // Resolved lazily: CategoriesStore itself depends on the item stores.
  protected get categories(): CategoriesStore {
    return this.injector.get(CategoriesStore);
  }

  override async create(input: TInput, clientId?: string): Promise<T> {
    const item = await super.create(input, clientId);
    this.categories.adjustCount(item.category, this.countField, 1);
    return item;
  }

  override async update(id: number, changes: Partial<TInput>): Promise<T> {
    const before = this.byId().get(id);
    const item = await super.update(id, changes);
    if (before && before.category !== item.category) {
      this.categories.adjustCount(before.category, this.countField, -1);
      this.categories.adjustCount(item.category, this.countField, 1);
    }
    return item;
  }

  override async remove(id: number): Promise<void> {
    const cached = this.byId().has(id);
    await super.remove(id);
    if (!cached) {
      // The category is unknown, so the counts can only be fixed by reloading.
      void this.categories.load(true);
    }
  }

  override removeWhere(predicate: (item: T) => boolean): void {
    for (const item of this.items().filter(predicate)) {
      this.categories.adjustCount(item.category, this.countField, -1);
    }
    super.removeWhere(predicate);
  }

  override remapReference(path: OutboxPath, from: number, to: number): void {
    if (path === 'categories') {
      this.remapField('category' as keyof T, from, to);
    }
  }

  /** Keeps category counts right for items added or moved on other devices. */
  override applyRemote(item: T): void {
    const before = this.byId().get(item.id);
    super.applyRemote(item);
    if (!before) {
      this.categories.adjustCount(item.category, this.countField, 1);
    } else if (before.category !== item.category) {
      this.categories.adjustCount(before.category, this.countField, -1);
      this.categories.adjustCount(item.category, this.countField, 1);
    }
  }
}

/** The user's own category, not one shared with them. */
export function isOwn(category: Category): boolean {
  return !category.role || category.role === 'owner';
}

/** An event with a repetition rule (a series). */
export function isSeries(event: CalendarEvent): boolean {
  return !!event.recurrence;
}

/** A series or an override of one of its occurrences. */
export function isRepeating(event: CalendarEvent): boolean {
  return !!event.recurrence || !!event.recurrence_parent;
}

/** A key for one occurrence (`<id>@<original start>`), or the id for a stored event. */
export function occurrenceKey(event: CalendarEvent): string {
  return event.is_occurrence && event.occurrence_start
    ? `${event.id}@${isoSeconds(event.occurrence_start)}`
    : String(event.id);
}

@Injectable({ providedIn: 'root' })
export class EventsStore extends CategorizedStore<CalendarEvent, CalendarEventInput> {
  protected readonly path = 'events';
  protected readonly countField = 'events_count';
  protected readonly searchFields = ['name', 'location', 'description'] as const;
  private readonly auth = inject(AuthService);
  private repeatingLoad: Promise<void> | null = null;

  /** Series (events with `recurrence`) in the cache. All are kept: see `loadRepeating`. */
  readonly series = computed(() => this.items().filter((event) => isSeries(event)));
  /** Original starts of overridden occurrences, by series id. */
  private readonly overridden = computed(() => {
    const result = new Map<number, string[]>();
    for (const event of this.items()) {
      if (event.recurrence_parent && event.original_start) {
        const parent = this.outbox.resolve(event.recurrence_parent);
        result.set(parent, [...(result.get(parent) ?? []), event.original_start]);
      }
    }
    return result;
  });

  /** The time zone a series is expanded in (that of the category's owner, as on the server). */
  timeZone(series: CalendarEvent): string {
    return (
      this.categories.byId().get(series.category)?.owner?.time_zone ||
      this.auth.user()?.time_zone ||
      Intl.DateTimeFormat().resolvedOptions().timeZone ||
      'UTC'
    );
  }

  /**
   * Loads every series and override (`?repeating=1`) into the cache and the device, once per
   * session (`force` reloads). Offline, the ones stored on the device are used.
   */
  loadRepeating(force = false): Promise<void> {
    if (this.repeatingLoad && !force) return this.repeatingLoad;
    const load = this.fetchMatching({ repeating: 1 })
      .then((items) => this.cacheItems(items))
      .catch((error) => {
        if (this.repeatingLoad === load) this.repeatingLoad = null;
        throw error;
      });
    this.repeatingLoad = load;
    return load;
  }

  /**
   * The occurrences of all series overlapping [from, to], as items standing for one
   * occurrence each: the series' fields with the occurrence's dates, `is_occurrence` and
   * `occurrence_start` (like the API's `expand=1`). Skipped and overridden ones are left out.
   */
  occurrencesIn(from: Date, to: Date, series = this.series()): CalendarEvent[] {
    const overridden = this.overridden();
    return series.flatMap((series) =>
      occurrences(
        { ...series, recurrence: series.recurrence! },
        this.timeZone(series),
        from.getTime(),
        to.getTime(),
        overridden.get(series.id) ?? [],
      ).map((occurrence) => ({
        ...series,
        start_date: occurrence.start,
        end_date: occurrence.end,
        occurrence_start: occurrence.originalStart,
        is_occurrence: true,
      })),
    );
  }

  /** The series' first occurrence starting at or after `from` (within 400 days), or null. */
  nextOccurrence(series: CalendarEvent, from = new Date()): CalendarEvent | null {
    const until = new Date(from.getTime() + 400 * DAY);
    return (
      this.occurrencesIn(from, until, [series]).find(
        (occurrence) => new Date(occurrence.start_date) >= from,
      ) ?? null
    );
  }

  /** The overrides of a series in the cache. */
  overridesOf(seriesId: number): CalendarEvent[] {
    const id = this.outbox.resolve(seriesId);
    return this.items().filter(
      (event) => event.recurrence_parent && this.outbox.resolve(event.recurrence_parent) === id,
    );
  }

  /**
   * Saves the event form opened on an occurrence of `series` (original start `occurrence`):
   * - `all`: edits the series;
   * - `this`: creates an override for that occurrence;
   * - `following`: ends the series before it and starts a new series there with the form's
   *   values (overrides from then on are dropped, as in other calendars).
   * Plain requests only, so it works offline (outbox) like every other edit.
   */
  async saveOccurrence(
    series: CalendarEvent,
    occurrence: string,
    scope: EditScope,
    input: CalendarEventInput,
  ): Promise<CalendarEvent> {
    if (scope === 'all') return this.update(series.id, input);
    if (scope === 'this') {
      return this.create({
        ...input,
        recurrence: null,
        exdates: [],
        recurrence_parent: series.id,
        original_start: isoSeconds(occurrence),
      });
    }
    const { before, after } = splitSeries(
      { ...series, recurrence: series.recurrence! },
      occurrence,
      this.timeZone(series),
    );
    const sameRule = input.recurrence === series.recurrence;
    if (!before) {
      return this.update(series.id, sameRule ? input : { ...input, exdates: [] });
    }
    await this.dropOverridesFrom(series.id, occurrence);
    await this.update(series.id, before);
    return this.create({
      ...input,
      recurrence: sameRule ? after.recurrence : input.recurrence,
      exdates: sameRule ? after.exdates : [],
    });
  }

  /**
   * Deletes an occurrence of `series` and, with `following`/`all`, the later ones / all of
   * them. `this` adds an exdate (and deletes the override standing for it, if any).
   */
  async removeOccurrence(series: CalendarEvent, occurrence: string, scope: EditScope) {
    const start = isoSeconds(occurrence);
    if (scope === 'this') {
      for (const override of this.overridesOf(series.id)) {
        if (override.original_start && isoSeconds(override.original_start) === start) {
          await this.remove(override.id);
        }
      }
      await this.update(series.id, {
        exdates: [...new Set([...(series.exdates ?? []).map((d) => isoSeconds(d)), start])].sort(),
      });
      return;
    }
    const before =
      scope === 'following'
        ? splitSeries({ ...series, recurrence: series.recurrence! }, start, this.timeZone(series))
            .before
        : null;
    if (!before) {
      await this.removeSeries(series.id);
      return;
    }
    await this.dropOverridesFrom(series.id, start);
    await this.update(series.id, before);
  }

  /** Deletes a series; the server deletes its overrides with it (cascade). */
  async removeSeries(id: number): Promise<void> {
    const resolved = this.outbox.resolve(id);
    await this.remove(resolved);
    this.removeWhere(
      (event) =>
        !!event.recurrence_parent && this.outbox.resolve(event.recurrence_parent) === resolved,
    );
  }

  private async dropOverridesFrom(seriesId: number, from: string) {
    for (const override of this.overridesOf(seriesId)) {
      if (override.original_start && Date.parse(override.original_start) >= Date.parse(from)) {
        await this.remove(override.id);
      }
    }
  }

  override wanted(event: CalendarEvent, now = Date.now()): boolean {
    return (
      this.byId().has(event.id) ||
      isRepeating(event) ||
      (new Date(event.end_date).getTime() >= now - EVENTS_KEPT_BEFORE_DAYS * DAY &&
        new Date(event.start_date).getTime() <= now + EVENTS_KEPT_AFTER_DAYS * DAY)
    );
  }

  /**
   * Keeps events from 30 days ago to 90 days ahead, every series and override (they are
   * expanded on the device), and any with queued changes.
   */
  override async prune(now = Date.now()): Promise<void> {
    const from = now - EVENTS_KEPT_BEFORE_DAYS * DAY;
    const until = now + EVENTS_KEPT_AFTER_DAYS * DAY;
    const pending = this.pendingIds();
    const stale = (await this.table.toArray())
      .filter((event) => !pending.has(event.id) && !isRepeating(event))
      .filter(
        (event) =>
          new Date(event.end_date).getTime() < from || new Date(event.start_date).getTime() > until,
      )
      .map((event) => event.id);
    await this.table.bulkDelete(stale);
  }

  override remapReference(path: OutboxPath, from: number, to: number): void {
    super.remapReference(path, from, to);
    if (path === 'events') {
      this.remapField('recurrence_parent', from, to);
    }
  }

  protected override defaults(): Partial<CalendarEvent> {
    return { location: '', description: '', reminders: [] };
  }
}

@Injectable({ providedIn: 'root' })
export class NotesStore extends CategorizedStore<Note, NoteInput> {
  protected readonly path = 'notes';
  protected readonly countField = 'notes_count';
  protected readonly searchFields = ['name', 'text'] as const;

  override wanted(note: Note, now = Date.now()): boolean {
    return (
      this.byId().has(note.id) ||
      new Date(note.updated_at).getTime() >= now - NOTES_KEPT_UPDATED_DAYS * DAY
    );
  }

  /** Remembers that a note was opened, so it stays available on the device. */
  async markOpened(id: number, now = Date.now()): Promise<void> {
    await this.db.notesOpened
      .put({ id: this.outbox.resolve(id), openedAt: now })
      .catch(() => undefined);
  }

  /** Keeps notes updated in the last 90 days or opened in the last 30 (and pending ones). */
  override async prune(now = Date.now()): Promise<void> {
    const opened = await this.db.notesOpened
      .where('openedAt')
      .aboveOrEqual(now - NOTES_KEPT_OPENED_DAYS * DAY)
      .reverse()
      .sortBy('openedAt');
    const keepOpened = new Set(opened.slice(0, NOTES_KEPT_OPENED_MAX).map((row) => row.id));
    const pending = this.pendingIds();
    const updatedSince = now - NOTES_KEPT_UPDATED_DAYS * DAY;
    const stale = (await this.table.toArray())
      .filter((note) => !pending.has(note.id) && !keepOpened.has(note.id))
      .filter((note) => new Date(note.updated_at).getTime() < updatedSince)
      .map((note) => note.id);
    await this.table.bulkDelete(stale);
    await this.db.notesOpened
      .where('openedAt')
      .below(now - NOTES_KEPT_OPENED_DAYS * DAY)
      .delete();
  }
}

/** A task's due date: `end_date`, else `start_date` (as on the server). */
export function dueDate(task: Task): string | null {
  return task.end_date ?? task.start_date;
}

/** The changes that finish or reopen a task; the time matters when they are sent later. */
export function statusChange(status: TaskStatus): Pick<TaskInput, 'status' | 'finished_at'> {
  return { status, finished_at: status === 'finished' ? new Date().toISOString() : null };
}

/** A task's place among the tasks with the same parent: the time of creation until it is moved. */
export function positionOf(task: Task): number {
  return task.position ?? Date.parse(task.created_at) / 1000;
}

export function comparePosition(a: Task, b: Task): number {
  return positionOf(a) - positionOf(b) || Date.parse(a.created_at) - Date.parse(b.created_at);
}

@Injectable({ providedIn: 'root' })
export class TasksStore extends CategorizedStore<Task, TaskInput> {
  protected readonly path = 'tasks';
  protected readonly countField = 'tasks_count';
  protected readonly searchFields = ['name', 'description'] as const;

  protected override defaults(): Partial<Task> {
    return {
      parent: null,
      start_date: null,
      end_date: null,
      description: '',
      priority: '',
      status: 'active',
      finished_at: null,
      repeat_from: 'due',
    };
  }

  override remapReference(path: OutboxPath, from: number, to: number): void {
    super.remapReference(path, from, to);
    if (path === 'tasks') {
      this.remapField('parent', from, to);
    }
  }

  /** New tasks come last. The position is sent, so that it stays the same once synced. */
  override create(input: TaskInput, clientId?: string): Promise<Task> {
    const last = this.items().reduce((max, task) => Math.max(max, positionOf(task)), 0);
    return super.create({ position: Math.max(Date.now() / 1000, last + 1), ...input }, clientId);
  }

  /** Finishing or reopening a task does the same with its subtasks, like the server. */
  override async update(id: number, changes: Partial<TaskInput>): Promise<Task> {
    const before = this.find(id);
    const task = await super.update(id, changes);
    if (!before || before.status === task.status) return task;
    const { status, finished_at } = task;
    const answered = task.version !== before.version;
    const queued = this.pendingIds();
    for (const subtask of this.descendants(task.id)) {
      const together =
        status === 'finished'
          ? subtask.status === 'active'
          : subtask.status === 'finished' &&
            !!before.finished_at &&
            sameValue(subtask.finished_at, before.finished_at);
      if (!together || !this.categories.canEdit(subtask.category)) continue;
      if (isTemporaryId(task.id) || queued.has(subtask.id)) {
        // The server may get this subtask only after its finished parent.
        await super.update(subtask.id, { status, finished_at });
      } else {
        const version = subtask.version && subtask.version + (answered ? 1 : 0);
        this.applyUpdate({ ...subtask, status, finished_at, version });
      }
    }
    return task;
  }

  override async remove(id: number): Promise<void> {
    id = this.outbox.resolve(id);
    await super.remove(id);
    // Subtasks are deleted on the server too.
    const gone = new Set([id, ...this.descendants(id).map((task) => task.id)]);
    this.removeWhere((task) => gone.has(task.id));
  }

  /** The subtasks of a task at every depth. */
  descendants(id: number): Task[] {
    const found = new Map<number, Task>();
    const parents = new Set([this.outbox.resolve(id)]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const task of this.items()) {
        if (task.parent !== null && parents.has(task.parent) && !parents.has(task.id)) {
          parents.add(task.id);
          found.set(task.id, task);
          grew = true;
        }
      }
    }
    return [...found.values()];
  }
}

@Injectable({ providedIn: 'root' })
export class CategoriesStore extends ResourceStore<Category, CategoryInput> {
  protected readonly path = 'categories';
  protected readonly searchFields = ['name', 'description'] as const;
  private readonly events = inject(EventsStore);
  private readonly notes = inject(NotesStore);
  private readonly tasks = inject(TasksStore);

  protected override defaults(): Partial<Category> {
    return {
      description: '',
      color: null,
      delete_finished_after: null,
      events_count: 0,
      notes_count: 0,
      tasks_count: 0,
      role: 'owner',
      owner: null,
      shared: false,
      muted: false,
    };
  }

  /** Categories whose items the user may change, their own first. */
  readonly editable = computed(() => {
    const editable = this.items().filter((category) => category.role !== 'viewer');
    return [
      ...editable.filter((category) => isOwn(category)),
      ...editable.filter((category) => !isOwn(category)),
    ];
  });

  readonly own = computed(() => this.items().filter((category) => isOwn(category)));

  /** Whether the user may change the items of a category (assumed while it isn't loaded). */
  canEdit(id: number): boolean {
    return this.byId().get(id)?.role !== 'viewer';
  }

  /** A category created offline keeps the counts of the items added to it meanwhile. */
  override synced(id: number, item: Entity): void {
    const local = this.byId().get(id);
    const category = item as Category;
    super.synced(
      id,
      local && id !== category.id
        ? {
            ...category,
            events_count: local.events_count,
            notes_count: local.notes_count,
            tasks_count: local.tasks_count,
          }
        : category,
    );
  }

  /** Deleting a category deletes its events, notes and tasks on the server. */
  override async remove(id: number): Promise<void> {
    id = this.outbox.resolve(id);
    await super.remove(id);
    this.events.removeWhere((event) => event.category === id);
    this.notes.removeWhere((note) => note.category === id);
    this.tasks.removeWhere((task) => task.category === id);
  }

  /** Applies a local change to a category's item count (no request). */
  adjustCount(id: number, field: CountField, delta: number): void {
    const category = this.byId().get(id);
    if (category) {
      this.upsert({ ...category, [field]: Math.max(0, category[field] + delta) });
    }
  }
}
