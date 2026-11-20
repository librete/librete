import { Injectable, computed, inject } from '@angular/core';

import { ConflictsService } from './conflicts.service';
import { OutboxPath, OutboxService, conflictKey } from './outbox.service';

export type SyncMarker = 'pending' | 'conflict' | null;

/** Per-item sync state for list rows and detail pages. */
@Injectable({ providedIn: 'root' })
export class SyncMarkers {
  private readonly outbox = inject(OutboxService);
  private readonly conflicts = inject(ConflictsService);

  private readonly pendingKeys = computed(
    () => new Set(this.outbox.changes().map((c) => conflictKey(c.path, this.outbox.resolve(c.id)))),
  );

  marker(path: OutboxPath, id: number): SyncMarker {
    const key = conflictKey(path, this.outbox.resolve(id));
    if (this.conflicts.keys().has(key)) return 'conflict';
    if (this.pendingKeys().has(key)) return 'pending';
    return null;
  }
}
