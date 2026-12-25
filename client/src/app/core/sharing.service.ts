import { HttpClient } from '@angular/common/http';
import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { AuthService } from './auth.service';
import { SyncService } from './sync.service';

export type ShareRole = 'viewer' | 'editor';

/** Someone a category is shared with, or an invitation that is still waiting. */
export interface Share {
  id: number;
  /** Empty when unknown (e.g. an invitation sent to an email address). */
  name: string;
  /** The invited address; only the owner gets it. */
  email: string;
  role: ShareRole;
  accepted: boolean;
  is_me: boolean;
  created_at: string;
}

/** An invitation to someone else's category. */
export interface Invitation {
  id: number;
  category_name: string;
  invited_by: { name: string; email: string };
  role: ShareRole;
  created_at: string;
}

// The service worker would answer from its cache when the server is slow.
const FRESH = { params: { 'ngsw-bypass': '' } };

/**
 * Who has access to categories (online only). What it changes on this device, such as the items
 * of a category that was joined or left, arrives through the normal sync.
 */
@Injectable({ providedIn: 'root' })
export class SharingService {
  private readonly http = inject(HttpClient);
  private readonly sync = inject(SyncService);
  private readonly _invitations = signal<Invitation[]>([]);
  /** Invitations waiting for this user's answer. */
  readonly invitations = this._invitations.asReadonly();

  constructor() {
    const auth = inject(AuthService);
    effect(() => {
      if (auth.token() === null) untracked(() => this._invitations.set([]));
    });
  }

  async loadInvitations(): Promise<void> {
    this._invitations.set(
      await firstValueFrom(this.http.get<Invitation[]>('/api/invitations/', FRESH)),
    );
  }

  async answer(invitation: Invitation, answer: 'accept' | 'decline'): Promise<void> {
    await firstValueFrom(this.http.post(`/api/invitations/${invitation.id}/${answer}/`, {}));
    this._invitations.update((list) => list.filter((item) => item.id !== invitation.id));
    if (answer === 'accept') await this.sync.syncAll();
  }

  shares(category: number): Promise<Share[]> {
    return firstValueFrom(this.http.get<Share[]>(this.url(category), FRESH));
  }

  invite(category: number, recipient: string, role: ShareRole): Promise<Share> {
    return firstValueFrom(this.http.post<Share>(this.url(category), { recipient, role }));
  }

  async update(
    category: number,
    share: Share,
    changes: { role: ShareRole } | { muted: boolean },
  ): Promise<Share> {
    const updated = await firstValueFrom(
      this.http.patch<Share>(`${this.url(category)}${share.id}/`, changes),
    );
    await this.sync.syncAll();
    return updated;
  }

  /** Removes someone, withdraws an invitation, or leaves (the user's own share). */
  async remove(category: number, share: Share): Promise<void> {
    await firstValueFrom(this.http.delete(`${this.url(category)}${share.id}/`));
    await this.sync.syncAll();
  }

  private url(category: number): string {
    return `/api/categories/${category}/shares/`;
  }
}
