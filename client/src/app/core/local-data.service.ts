import { Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { debounceTime, merge } from 'rxjs';

import { AuthService } from './auth.service';
import { ConflictsService } from './conflicts.service';
import { OutboxService } from './outbox.service';
import { LOCAL_DB } from './local-db';
import { CategoriesStore, EventsStore, NotesStore, TasksStore } from './stores';
import { SyncService } from './sync.service';
import { TAB_CHANNEL } from './tabs';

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
  private readonly outbox = inject(OutboxService);
  private readonly channel = inject(TAB_CHANNEL);
  /** Set while applying another tab's changes, so they are not announced back. */
  private refreshing = false;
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

    // Other tabs of the PWA share the device data: tell them about changes, and refresh
    // when they change something.
    merge(...this.stores.map((store) => store.changed))
      .pipe(debounceTime(250), takeUntilDestroyed())
      .subscribe(() => {
        if (!this.refreshing) this.channel.post('data');
      });
    this.channel.listen((message) => void this.onTabMessage(message));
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

  private async onTabMessage(message: string): Promise<void> {
    if (!this.auth.isAuthenticated()) return;
    if (message === 'outbox') {
      await this.outbox.restore();
    } else if (message === 'conflicts') {
      await this.conflicts.restore();
    } else if (message === 'data') {
      this.refreshing = true;
      try {
        await Promise.all(this.stores.map((store) => store.refreshFromDevice()));
      } finally {
        // Changes caused by the refresh itself are announced after the debounce: keep quiet
        // until then.
        setTimeout(() => (this.refreshing = false), 500);
      }
    }
  }

  async clear(): Promise<void> {
    await Promise.all(this.stores.map((store) => store.whenPersisted()));
    await this.db.clearAll().catch(() => undefined);
  }
}
