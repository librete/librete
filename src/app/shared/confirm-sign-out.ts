import { OutboxService } from '../core/outbox.service';
import { UiService } from '../core/ui.service';

/** Signing out discards changes not yet synced, so ask first when there are any. */
export async function confirmSignOut(ui: UiService, outbox: OutboxService): Promise<boolean> {
  const count = outbox.count();
  if (!count) return true;
  return ui.confirm({
    header: 'offline.signOut.title',
    message: 'offline.signOut.message',
    params: { count },
    confirm: 'menu.signOut',
  });
}
