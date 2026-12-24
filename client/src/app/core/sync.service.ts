import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { AuthService } from './auth.service';
import { ConnectivityService } from './connectivity.service';
import { LOCAL_DB } from './local-db';
import { Entity } from './models';
import { OutboxPath, OutboxService } from './outbox.service';
import { ResourceStore } from './resource-store';
import { CategoriesStore, EventsStore, NotesStore, TasksStore } from './stores';
import { SYNC_LOCK, TAB_CHANNEL, TAB_LOCK } from './tabs';

interface SyncChange {
  seq: number;
  type: OutboxPath;
  id: number;
  op: 'upsert' | 'delete';
  data: Entity | null;
}

interface SyncResponse {
  cursor: number;
  has_more: boolean;
  changes: SyncChange[];
}

const CURSOR_KEY = 'sync-cursor';
const LAST_SYNC_KEY = 'last-sync';
const LIMIT = 500;

/**
 * Delta sync: brings in changes made on other devices (creates, edits, deletions) since the
 * last sync, using the API's change log (`/api/sync/?since=<cursor>`). Items with queued local
 * changes are left alone; the outbox detects conflicts for them when it sends.
 */
@Injectable({ providedIn: 'root' })
export class SyncService {
  private readonly http = inject(HttpClient);
  private readonly db = inject(LOCAL_DB);
  private readonly auth = inject(AuthService);
  private readonly connectivity = inject(ConnectivityService);
  private readonly outbox = inject(OutboxService);
  private readonly lock = inject(TAB_LOCK);
  private readonly channel = inject(TAB_CHANNEL);
  private readonly stores: Record<OutboxPath, ResourceStore<Entity, unknown>> = {
    categories: inject(CategoriesStore) as unknown as ResourceStore<Entity, unknown>,
    events: inject(EventsStore) as unknown as ResourceStore<Entity, unknown>,
    notes: inject(NotesStore) as unknown as ResourceStore<Entity, unknown>,
    tasks: inject(TasksStore) as unknown as ResourceStore<Entity, unknown>,
  };

  private running: Promise<void> | null = null;
  private readonly _lastSyncAt = signal<number | null>(null);
  private readonly _syncing = signal(false);
  /** When changes from the server were last brought in (ms since the epoch). */
  readonly lastSyncAt = this._lastSyncAt.asReadonly();
  readonly syncing = this._syncing.asReadonly();

  /**
   * At start-up: remembers where the server's change log is before the first full load, so
   * nothing changed in between is missed.
   */
  async init(): Promise<void> {
    const last = await this.db.meta.get(LAST_SYNC_KEY).catch(() => undefined);
    this._lastSyncAt.set((last?.value as number | undefined) ?? null);
    if ((await this.cursor()) === null && this.connectivity.reachable()) {
      try {
        const response = await firstValueFrom(this.http.get<SyncResponse>('/api/sync/'));
        await this.saveCursor(response.cursor);
      } catch {
        // Retried by the next sync.
      }
    }
  }

  /** Sends queued changes, then brings in changes made elsewhere ("Sync now"). */
  async syncAll(): Promise<void> {
    if (!this.auth.isAuthenticated() || !this.connectivity.reachable()) return;
    await this.outbox.flush().catch(() => undefined);
    await this.sync();
  }

  /** Brings in changes made elsewhere (serialised). */
  sync(): Promise<void> {
    this.running ??= this.lock(SYNC_LOCK, () => this.run()).finally(() => (this.running = null));
    return this.running;
  }

  private async run(): Promise<void> {
    if (!this.auth.isAuthenticated() || !this.connectivity.reachable()) return;
    this._syncing.set(true);
    try {
      let cursor: number | null = await this.cursor();
      if (cursor === null) {
        // No position yet (e.g. it could not be fetched at start-up): take the current one and
        // reload everything, so changes made before it are not missed.
        await this.init();
        await this.reloadAll();
        return;
      }
      const touched = new Set<OutboxPath>();
      for (;;) {
        const params: HttpParams = new HttpParams().set('since', cursor).set('limit', LIMIT);
        const response = await firstValueFrom(
          this.http.get<SyncResponse>('/api/sync/', { params }),
        );
        for (const change of response.changes) {
          if (this.apply(change)) touched.add(change.type);
        }
        // The position must not get ahead of the data: if the app closes in between, these
        // changes would never be requested again.
        await Promise.all(Object.values(this.stores).map((store) => store.whenPersisted()));
        cursor = response.cursor;
        await this.saveCursor(cursor);
        if (!response.has_more) break;
      }
      const now = Date.now();
      this._lastSyncAt.set(now);
      await this.db.meta.put({ key: LAST_SYNC_KEY, value: now }).catch(() => undefined);
      if (touched.size) this.channel.post('data');
      // Lists may need new items in the right place (only the server knows the order).
      await Promise.all(
        [...touched].map((path) => this.stores[path].reloadQueries().catch(() => undefined)),
      );
    } catch {
      // Unreachable or failing: the connectivity service and the next sync deal with it.
    } finally {
      this._syncing.set(false);
    }
  }

  private async reloadAll(): Promise<void> {
    await Promise.all(
      Object.values(this.stores).map(async (store) => {
        if (store.loaded()) await store.load(true).catch(() => undefined);
        await store.reloadQueries().catch(() => undefined);
      }),
    );
  }

  /** Applies one change; true when it changed data on this device. */
  private apply(change: SyncChange): boolean {
    const store = this.stores[change.type];
    if (!store) return false;
    // Queued local changes win until they are sent (conflicts are detected then).
    const pending = this.outbox
      .pending(change.type)
      .some((c) => this.outbox.resolve(c.id) === change.id);
    if (pending) return false;
    if (change.op === 'delete' || !change.data) {
      store.removeRemote(change.id);
      return true;
    }
    if (!store.wanted(change.data)) return false;
    store.applyRemote(change.data);
    return true;
  }

  private async cursor(): Promise<number | null> {
    const row = await this.db.meta.get(CURSOR_KEY).catch(() => undefined);
    return typeof row?.value === 'number' ? row.value : null;
  }

  private async saveCursor(cursor: number): Promise<void> {
    await this.db.meta.put({ key: CURSOR_KEY, value: cursor }).catch(() => undefined);
  }
}
