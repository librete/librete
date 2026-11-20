import { Injectable, inject } from '@angular/core';

import { AuthService } from './auth.service';
import { ConflictsService } from './conflicts.service';
import { LOCAL_DB } from './local-db';
import { CategoriesStore, EventsStore, NotesStore, TasksStore } from './stores';
import { SyncService } from './sync.service';

const OWNER_KEY = 'owner';

/**
 * The device copy of the user's data: loads it at start-up, prunes it to the retention
 * window, makes sure it belongs to the signed-in user, and deletes it on sign-out.
 */
@Injectable({ providedIn: 'root' })
export class LocalDataService {
  private readonly db = inject(LOCAL_DB);
  private readonly auth = inject(AuthService);
  private readonly conflicts = inject(ConflictsService);
  private readonly sync = inject(SyncService);
  private readonly stores = [
    inject(CategoriesStore),
    inject(EventsStore),
    inject(NotesStore),
    inject(TasksStore),
  ];

  constructor() {
    this.auth.signedOut.subscribe(() => void this.clear());
    // Signing in after start-up: set up the device data and the sync position now.
    this.auth.signedIn.subscribe(() => void this.init());
  }

  /** Call after the session has been restored. */
  async init(): Promise<void> {
    const userId = this.auth.user()?.id;
    if (!this.auth.isAuthenticated()) {
      await this.clear();
      return;
    }
    const owner = await this.db.meta.get(OWNER_KEY).catch(() => undefined);
    if (userId !== undefined && owner && owner.value !== userId) {
      await this.clear(); // another account's data
    }
    if (userId !== undefined) {
      await this.db.meta.put({ key: OWNER_KEY, value: userId }).catch(() => undefined);
    }
    await Promise.all(this.stores.map((store) => store.prune().catch(() => undefined)));
    await Promise.all(this.stores.map((store) => store.hydrate()));
    await this.conflicts.restore();
    await this.sync.init();
    // Browsers may evict site data under storage pressure unless asked not to.
    void navigator.storage?.persist?.().catch(() => undefined);
  }

  async clear(): Promise<void> {
    await Promise.all(this.stores.map((store) => store.whenPersisted()));
    await this.db.clearAll().catch(() => undefined);
  }
}
