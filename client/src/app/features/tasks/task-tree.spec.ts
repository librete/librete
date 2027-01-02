import { Component, signal, viewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Preferences } from '@capacitor/preferences';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Category, Task } from '../../core/models';
import { CategoriesStore, TasksStore } from '../../core/stores';
import { registerIcons } from '../../icons';
import { flushPromises, setup } from '../../testing';
import { CollapsedTasks } from './collapsed-tasks';
import { TaskTree } from './task-tree';

const ROW_HEIGHT = 50;
const task = (id: number, parent: number | null = null, extra: Partial<Task> = {}): Task => ({
  id,
  name: `Task ${id}`,
  category: 1,
  parent,
  position: id,
  start_date: null,
  end_date: null,
  description: '',
  priority: '',
  status: 'active',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  ...extra,
});
const category = (id: number, extra: Partial<Category> = {}) =>
  ({ id, name: `Category ${id}`, role: 'owner', ...extra }) as Category;

@Component({
  imports: [TaskTree],
  template: `<app-task-tree [tasks]="tasks()" [root]="root()" />`,
})
class Host {
  readonly tasks = signal<Task[]>([]);
  readonly root = signal<number | null>(null);
  readonly tree = viewChild.required(TaskTree);
}

describe('TaskTree', () => {
  let fixture: ComponentFixture<Host>;
  let update: ReturnType<typeof vi.fn>;
  let store: TasksStore;

  /** What is on the screen: a dash per level. */
  const shown = () =>
    [...fixture.nativeElement.querySelectorAll('.row:not(.carried, .closing)')].map(
      (row: HTMLElement) => '-'.repeat(Number(row.dataset['depth'])) + row.dataset['task'],
    );
  const render = async (tasks: Task[]) => {
    store.cacheItems(tasks);
    fixture.componentInstance.tasks.set(tasks);
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const handle = (id: number): HTMLElement =>
    fixture.nativeElement.querySelector(`[data-task="${id}"] .handle`);
  const pointer = (id: number, type: string, x: number, y: number, on = handle(id)) => {
    const event = new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true });
    Object.assign(event, { pointerId: 1, isPrimary: true, pointerType: 'touch' });
    on.dispatchEvent(event);
    fixture.detectChanges();
  };
  /** Drags a row by this many rows down and levels to the right. */
  const drag = async (id: number, rows: number, levels: number) => {
    pointer(id, 'pointerdown', 100, 100);
    pointer(id, 'pointermove', 100 + levels * 30, 100 + rows * (ROW_HEIGHT - 5));
    const preview = shown();
    pointer(id, 'pointerup', 100 + levels * 30, 100 + rows * (ROW_HEIGHT - 5));
    await flushPromises();
    fixture.detectChanges();
    return preview;
  };
  const press = async (id: number, key: string) => {
    handle(id).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    await flushPromises();
  };

  beforeEach(async () => {
    await Preferences.clear();
    registerIcons();
    setup();
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(ROW_HEIGHT);
    store = TestBed.inject(TasksStore);
    update = vi.spyOn(store, 'update').mockResolvedValue({} as Task) as never;
    const categories = TestBed.inject(CategoriesStore);
    TestBed.tick(); // signed out: the stores forget everything once
    categories.cacheItems([category(1), category(2)]);
    fixture = TestBed.createComponent(Host);
  });

  it('dragging to the right puts a task under the one above it', async () => {
    await render([task(1), task(2), task(3)]);
    expect(await drag(2, 0, 1)).toEqual(['1', '-2', '3']);
    expect(update.mock.calls).toEqual([[2, { parent: 1 }]]);
  });

  it('under a task that has subtasks it goes last', async () => {
    await render([task(1), task(2, 1), task(3)]);
    await drag(3, 0, 1);
    expect(update.mock.calls).toEqual([[3, { parent: 1, position: 3 }]]);
  });

  it('dragging to the left moves it one level up, after its old parent', async () => {
    await render([task(1), task(2, 1), task(3, 1), task(4)]);
    await drag(2, 0, -1);
    expect(update.mock.calls).toEqual([[2, { parent: null, position: 2.5 }]]);
  });

  it('on a task’s page the first level is under that task', async () => {
    const all = [task(9), task(1, 9), task(2, 1)];
    store.cacheItems(all);
    fixture.componentInstance.root.set(9);
    await render(all.slice(1));
    expect(shown()).toEqual(['1', '-2']);
    await drag(2, 0, -1);
    expect(update.mock.calls).toEqual([[2, { parent: 9, position: 2 }]]);
  });

  it('dragging up and down changes the order, with the subtasks', async () => {
    await render([task(1), task(2, 1), task(3), task(4)]);
    expect(await drag(1, 1, 0)).toEqual(['1', '3', '4']); // drawn with a transform
    expect(update.mock.calls).toEqual([[1, { position: 3.5 }]]);
    update.mockClear();
    await drag(4, -3, 0);
    expect(update.mock.calls).toEqual([[4, { position: 0 }]]);
  });

  it('does nothing when it is dropped where it was, or cancelled', async () => {
    await render([task(1), task(2)]);
    await drag(2, 0, 0);
    pointer(2, 'pointerdown', 100, 100);
    pointer(2, 'pointermove', 140, 100);
    expect(shown()).toEqual(['1', '-2']);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(shown()).toEqual(['1', '2']);
    pointer(2, 'pointerup', 140, 100);
    await flushPromises();
    expect(update).not.toHaveBeenCalled();
  });

  it('lets go of a task that is gone when it is dropped', async () => {
    await render([task(1), task(-2), task(3)]);
    pointer(-2, 'pointerdown', 100, 100);
    pointer(-2, 'pointermove', 140, 100);
    await render([task(1), task(2), task(3)]); // synced: it has another id now
    pointer(1, 'pointerup', 140, 100);
    await flushPromises();
    expect(update).not.toHaveBeenCalled();
    await drag(2, 0, 1);
    expect(update.mock.calls).toEqual([[2, { parent: 1 }]]);
  });

  it('a finger held on a task picks it up; one that moves scrolls', async () => {
    await render([task(1), task(2), task(3)]);
    const name = (id: number): HTMLElement =>
      fixture.nativeElement.querySelector(`[data-task="${id}"] .name`);
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    pointer(2, 'pointerdown', 100, 100, name(2));
    pointer(2, 'pointermove', 100, 120, name(2));
    await wait(400);
    pointer(2, 'pointermove', 140, 120, name(2));
    expect(shown()).toEqual(['1', '2', '3']);
    pointer(2, 'pointerup', 140, 120, name(2));

    pointer(2, 'pointerdown', 100, 100, name(2));
    await wait(400);
    pointer(2, 'pointermove', 140, 100, name(2));
    expect(shown()).toEqual(['1', '-2', '3']);
    pointer(2, 'pointerup', 140, 100, name(2));
    const opened = vi.fn();
    name(2).addEventListener('click', opened);
    name(2).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(opened).not.toHaveBeenCalled();
    await flushPromises();
    expect(update.mock.calls).toEqual([[2, { parent: 1 }]]);
  });

  it('shows a move at once, and another one before it is saved', async () => {
    await render([task(1), task(2), task(3)]);
    const saved: (() => void)[] = [];
    update.mockImplementation(() => new Promise<void>((resolve) => saved.push(resolve)));
    await drag(2, 0, 1);
    expect(shown()).toEqual(['1', '-2', '3']);
    await drag(3, 0, 1);
    expect(shown()).toEqual(['1', '-2', '-3']);
    expect(update.mock.calls).toEqual([[2, { parent: 1 }]]);
    saved.shift()?.();
    await flushPromises();
    expect(update.mock.calls[1]).toEqual([3, { parent: 1, position: 3 }]);
  });

  it('the arrow keys do the same', async () => {
    await render([task(1), task(2, 1), task(3), task(4)]);
    await press(3, 'ArrowRight');
    await press(2, 'ArrowLeft');
    await press(4, 'ArrowUp');
    await press(1, 'ArrowDown');
    await press(1, 'ArrowUp');
    expect(update.mock.calls).toEqual([
      [3, { parent: 1, position: 3 }],
      [2, { parent: null, position: 2 }],
      [4, { position: 2 }],
      [1, { position: 3.5 }],
    ]);
  });

  it('doesn’t put a task where the server refuses it or where it would disappear', async () => {
    TestBed.inject(CategoriesStore).cacheItems([
      category(3, { role: 'editor', owner: { name: 'Ana', time_zone: 'UTC' } }),
      category(4, { role: 'viewer', owner: { name: 'Ana', time_zone: 'UTC' } }),
    ]);
    await render([
      task(1, null, { category: 3 }),
      task(2),
      task(3, null, { category: 2 }),
      task(4, null, { status: 'finished' }),
      task(5),
      task(6, null, { category: 4 }),
    ]);
    expect(await drag(2, 0, 1)).toContain('2'); // another owner's
    expect(await drag(3, 0, 1)).toContain('-3'); // both are my own categories
    expect(await drag(5, 0, 1)).toContain('5'); // finished
    expect(handle(6)).toBeNull();
    expect(update.mock.calls).toEqual([[3, { parent: 2 }]]);
  });

  it('hides and shows subtasks, and remembers it', async () => {
    await render([task(1), task(2, 1), task(3, 2), task(4, 1), task(5)]);
    expect(shown()).toEqual(['1', '-2', '--3', '-4', '5']);
    fixture.nativeElement.querySelector('[data-task="2"] .expand').click();
    fixture.detectChanges();
    expect(shown()).toEqual(['1', '-2', '-4', '5']);

    // All of them: only the first level stays, and what was hidden before stays hidden.
    const tree = fixture.componentInstance.tree();
    tree.foldAll();
    fixture.detectChanges();
    expect(shown()).toEqual(['1', '5']);
    expect(tree.folded()).toBe(true);
    const again = TestBed.runInInjectionContext(() => new CollapsedTasks());
    await flushPromises();
    expect([1, 2, 4].map((id) => again.has(task(id)))).toEqual([true, true, false]);

    tree.foldAll();
    fixture.detectChanges();
    expect(shown()).toEqual(['1', '-2', '-4', '5']);
  });

  it('opens a task with hidden subtasks when another is put there', async () => {
    await render([task(1), task(2, 1), task(3)]);
    fixture.componentInstance.tree().foldAll();
    fixture.detectChanges();
    await drag(3, 0, 1);
    expect(update.mock.calls).toEqual([[3, { parent: 1, position: 3 }]]);
    expect(shown()).toContain('-2');
  });

  it('a finished task hides its subtasks until it is opened', async () => {
    const family = (status: 'active' | 'finished') => [
      task(1, null, { status }),
      task(2, 1, { status }),
    ];
    await render(family('active'));
    await render(family('finished'));
    expect(shown()).toEqual(['1']);
    fixture.nativeElement.querySelector('.expand').click();
    fixture.detectChanges();
    expect(shown()).toEqual(['1', '-2']);

    await render(family('active'));
    expect(shown()).toEqual(['1', '-2']);
    await render(family('finished'));
    expect(shown()).toEqual(['1']);
  });
});
