import { Category } from '../../core/models';
import { UiService } from '../../core/ui.service';

/** Deleting a category also deletes its items, so the dialog says how many. */
export function confirmCategoryDelete(ui: UiService, category: Category): Promise<boolean> {
  const items = category.events_count + category.notes_count + category.tasks_count;
  return ui.confirm({
    header: 'categories.delete.title',
    message: items ? 'categories.delete.messageWithItems' : 'categories.delete.message',
    params: {
      name: category.name,
      events: category.events_count,
      notes: category.notes_count,
      tasks: category.tasks_count,
    },
  });
}
