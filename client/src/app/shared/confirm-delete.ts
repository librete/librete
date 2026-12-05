import { Entity } from '../core/models';
import { UiService } from '../core/ui.service';

/**
 * Asks for confirmation and deletes `item` with `remove`. Translation keys come from
 * `<prefix>.delete.{title,message,done}`. Resolves to true when the item was deleted.
 */
export async function confirmDelete(
  ui: UiService,
  prefix: 'events' | 'notes' | 'tasks',
  item: Entity,
  remove: () => Promise<void>,
  message = `${prefix}.delete.message`,
  params: object = {},
): Promise<boolean> {
  const confirmed = await ui.confirm({
    header: `${prefix}.delete.title`,
    message,
    params: { name: item.name, ...params },
  });
  if (!confirmed) return false;
  try {
    await remove();
    await ui.toast(`${prefix}.delete.done`);
    return true;
  } catch (error) {
    await ui.error(error);
    return false;
  }
}
