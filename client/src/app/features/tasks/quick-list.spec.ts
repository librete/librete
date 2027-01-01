import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TaskInput } from '../../core/models';
import { TasksStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { flushPromises, setup } from '../../testing';
import { QuickList, taskNames } from './quick-list';

describe('taskNames', () => {
  it('takes one name per line and skips empty ones', () => {
    expect(taskNames(' Milk \r\n\n  \nEggs tomorrow')).toEqual(['Milk', 'Eggs tomorrow']);
  });

  it('drops bullets and checkboxes, but nothing that belongs to the name', () => {
    expect(taskNames('- Milk\n* Eggs\n• Tea\n- [ ] Bread\n- [x] Salt\n[ ] Rice')).toEqual([
      'Milk',
      'Eggs',
      'Tea',
      'Bread',
      'Salt',
      'Rice',
    ]);
    expect(taskNames('-5 °C glue\n2. floor lamp\n[old] shelf')).toEqual([
      '-5 °C glue',
      '2. floor lamp',
      '[old] shelf',
    ]);
  });
});

/** The component's state; its template is not rendered. */
interface State {
  text: { (): string; set(value: string): void };
  queue(): string[];
  add(): Promise<void>;
}

describe('QuickList', () => {
  let create: ReturnType<typeof vi.fn<(input: TaskInput) => Promise<void>>>;
  let fixture: ComponentFixture<QuickList>;
  let list: State;
  const ui = { error: vi.fn(async () => undefined), toast: vi.fn(async () => undefined) };
  const created = () => create.mock.calls.map(([input]) => input.name);

  beforeEach(() => {
    vi.clearAllMocks();
    create = vi.fn(async () => undefined);
    TestBed.overrideComponent(QuickList, { set: { template: '', imports: [] } });
    setup([
      { provide: UiService, useValue: ui },
      { provide: TasksStore, useValue: { create: (input: TaskInput) => create(input) } },
    ]);
    fixture = TestBed.createComponent(QuickList);
    fixture.componentRef.setInput('category', 3);
    list = fixture.componentInstance as unknown as State;
  });

  const add = (text: string) => {
    list.text.set(text);
    return list.add();
  };

  it('adds a task to the category and empties the field', async () => {
    await add('Milk');
    expect(create).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: 'Milk', category: 3, parent: null, status: 'active' }),
    );
    // The server fills in the user's default reminders.
    expect(create.mock.calls[0][0]).not.toHaveProperty('reminders');
    expect(list.text()).toBe('');
  });

  it('adds subtasks to the parent, one per line', async () => {
    fixture.componentRef.setInput('parent', 7);
    await add('- Milk\n- Eggs');
    expect(created()).toEqual(['Milk', 'Eggs']);
    expect(create.mock.calls.every(([input]) => input.parent === 7)).toBe(true);
  });

  it('adds nothing for an empty field', async () => {
    await add('  \n ');
    expect(create).not.toHaveBeenCalled();
  });

  it('accepts more names while one is being saved, and keeps their order', async () => {
    const answers: (() => void)[] = [];
    create.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const saved = add('Milk');
    void add('Eggs');
    expect(list.text()).toBe('');
    expect(list.queue()).toEqual(['Milk', 'Eggs']);
    expect(created()).toEqual(['Milk']);
    answers[0]();
    await flushPromises();
    expect(created()).toEqual(['Milk', 'Eggs']);
    expect(list.queue()).toEqual(['Eggs']);
    answers[1]();
    await saved;
    expect(list.queue()).toEqual([]);
  });

  it('puts what was not saved back before what was typed meanwhile', async () => {
    create.mockImplementation(async ({ name }) => {
      if (name === 'Eggs') {
        list.text.set('Bre');
        throw new Error('refused');
      }
    });
    await add('Milk\nEggs\nTea');
    expect(created()).toEqual(['Milk', 'Eggs']);
    expect(list.text()).toBe('Eggs\nTea\nBre');
    expect(list.queue()).toEqual([]);
    expect(ui.error).toHaveBeenCalledOnce();

    create.mockResolvedValue(undefined);
    await list.add();
    expect(created().slice(2)).toEqual(['Eggs', 'Tea', 'Bre']);
  });

  it('keeps the text when a name is too long', async () => {
    const text = `Milk\n${'x'.repeat(255)}`;
    await add(text);
    expect(create).not.toHaveBeenCalled();
    expect(list.text()).toBe(text);
    expect(ui.toast).toHaveBeenCalledWith('forms.errors.maxLength', { length: 254 }, 'danger');
  });
});
