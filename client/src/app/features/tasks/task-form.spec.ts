import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AssistantService } from '../../core/assistant.service';
import { AuthService } from '../../core/auth.service';
import { Category, Task } from '../../core/models';
import { PushService } from '../../core/push.service';
import { CategoriesStore, TasksStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { API, flushPromises, setup } from '../../testing';
import TaskFormPage from './task-form.page';

const MINE = 1;
const MINE_TOO = 2;
const CLUB = 3;
const TEAM = 4;
const category = (id: number, role: Category['role']) => ({ id, name: `${id}`, role }) as Category;
const task = (id: number, category: number, parent: number | null = null) =>
  ({
    id,
    name: `Task ${id}`,
    category,
    parent,
    status: 'active',
    reminders: [],
  }) as unknown as Task;

/** The form's logic; its template is not rendered. */
interface Form {
  form: TaskFormPage['form'];
  parentOptions(): Task[];
  ngOnInit(): Promise<void>;
  save(): Promise<void>;
}

describe('TaskFormPage: parent task', () => {
  let tasks: TasksStore;
  let update: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    TestBed.overrideComponent(TaskFormPage, {
      set: { template: '', templateUrl: undefined, styleUrl: undefined, imports: [] },
    });
    const { http, storage } = setup([
      { provide: PushService, useValue: {} },
      {
        provide: UiService,
        useValue: { saved: async () => undefined, error: vi.fn(), loadError: vi.fn() },
      },
      {
        provide: AssistantService,
        useValue: { proposal: async () => undefined, accepted: async () => undefined },
      },
    ]);
    // Signed in, so that the stores keep their data.
    storage.token = 'tok';
    const restore = TestBed.inject(AuthService).restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush({ id: 1 });
    await restore;
    const categories = TestBed.inject(CategoriesStore);
    tasks = TestBed.inject(TasksStore);
    vi.spyOn(categories, 'load').mockResolvedValue(undefined);
    vi.spyOn(tasks, 'load').mockResolvedValue(undefined);
    vi.spyOn(tasks, 'get').mockImplementation(async (id) => tasks.find(id)!);
    update = vi.fn(async (id: number) => tasks.find(id)!);
    tasks.update = update as unknown as TasksStore['update'];
    categories.cacheItems([
      category(MINE, 'owner'),
      category(MINE_TOO, 'owner'),
      category(CLUB, 'editor'),
      category(TEAM, 'editor'),
    ]);
    tasks.cacheItems([
      task(10, MINE),
      task(11, MINE, 10),
      task(12, MINE_TOO),
      task(30, CLUB),
      task(31, CLUB, 30),
      task(32, CLUB, 999), // its parent is in a category of the owner that isn't shared
      task(40, TEAM),
    ]);
  });

  async function open(id: number): Promise<Form> {
    const fixture = TestBed.createComponent(TaskFormPage);
    fixture.componentRef.setInput('id', String(id));
    const page = fixture.componentInstance as unknown as Form;
    await page.ngOnInit();
    return page;
  }
  const options = (page: Form) => page.parentOptions().map((t) => t.id);
  async function savedParent(page: Form) {
    await page.save();
    expect(update).toHaveBeenCalledTimes(1);
    return update.mock.calls[0][1].parent;
  }

  it('offers tasks of all own categories, but not the task itself or its subtasks', async () => {
    expect(options(await open(12))).toEqual([10, 11]);
    expect(options(await open(10))).toEqual([12]);
  });

  it('offers only tasks of the same category in one that is shared with me', async () => {
    const page = await open(31);
    expect(options(page)).toEqual([30, 32]);
    page.form.patchValue({ category: TEAM });
    expect(options(page)).toEqual([40]);
  });

  it('keeps a parent this user cannot see', async () => {
    const page = await open(32);
    page.form.patchValue({ name: 'Renamed' });
    expect(await savedParent(page)).toBe(999);
  });

  it('keeps the parent when moving between own categories', async () => {
    const page = await open(11);
    page.form.patchValue({ category: MINE_TOO });
    expect(await savedParent(page)).toBe(10);
  });

  it('drops the parent when moving to someone else’s category', async () => {
    const page = await open(11);
    page.form.patchValue({ category: CLUB });
    expect(await savedParent(page)).toBeNull();
  });
});
