import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { API, FakeTokenStorage, flushPromises, setup } from '../testing';
import { AuthService } from './auth.service';
import { Invitation, Share, SharingService } from './sharing.service';
import { CategoriesStore, isOwn } from './stores';
import { SyncService } from './sync.service';

const invitation: Invitation = {
  id: 3,
  category_name: 'Club',
  invited_by: { name: 'Ann', email: 'ann@example.com' },
  role: 'viewer',
  created_at: '2026-01-01T00:00:00Z',
};

describe('sharing', () => {
  let http: HttpTestingController;
  let storage: FakeTokenStorage;
  let sharing: SharingService;
  let syncAll: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    ({ http, storage } = setup());
    sharing = TestBed.inject(SharingService);
    syncAll = vi.spyOn(TestBed.inject(SyncService), 'syncAll').mockResolvedValue(undefined);
    storage.token = 'tok';
    const restore = TestBed.inject(AuthService).restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush({ id: 1 });
    await restore;
  });

  async function loadInvitations() {
    const load = sharing.loadInvitations();
    http.expectOne((r) => r.url === `${API}/api/invitations/`).flush([invitation]);
    await load;
  }

  it('brings in the category after accepting an invitation', async () => {
    await loadInvitations();
    expect(sharing.invitations()).toEqual([invitation]);
    const answer = sharing.answer(invitation, 'accept');
    http.expectOne(`${API}/api/invitations/3/accept/`).flush(null, { status: 204, statusText: '' });
    await answer;
    expect(sharing.invitations()).toEqual([]);
    expect(syncAll).toHaveBeenCalledTimes(1);
  });

  it('keeps an invitation whose answer failed', async () => {
    await loadInvitations();
    const answer = sharing.answer(invitation, 'decline');
    http
      .expectOne(`${API}/api/invitations/3/decline/`)
      .flush(null, { status: 500, statusText: 'Error' });
    await expect(answer).rejects.toBeTruthy();
    expect(sharing.invitations()).toEqual([invitation]);
  });

  it('forgets the invitations on sign-out', async () => {
    await loadInvitations();
    const logout = TestBed.inject(AuthService).logout();
    http.expectOne(`${API}/_allauth/app/v1/auth/session`).flush({});
    await logout;
    TestBed.tick();
    expect(sharing.invitations()).toEqual([]);
  });

  it('syncs after leaving a category', async () => {
    const leave = sharing.remove(7, { id: 9 } as Share);
    http
      .expectOne({ method: 'DELETE', url: `${API}/api/categories/7/shares/9/` })
      .flush(null, { status: 204, statusText: '' });
    await leave;
    expect(syncAll).toHaveBeenCalledTimes(1);
  });

  it('knows which categories can be edited, own ones first', async () => {
    const categories = TestBed.inject(CategoriesStore);
    const load = categories.load();
    http
      .expectOne((r) => r.url === `${API}/api/categories/`)
      .flush({
        count: 4,
        next: null,
        previous: null,
        results: [
          { id: 1, name: 'Shared, can edit', role: 'editor' },
          { id: 2, name: 'Shared, can view', role: 'viewer' },
          { id: 3, name: 'Mine', role: 'owner' },
          { id: 4, name: 'Stored before sharing existed' },
        ],
      });
    await load;
    expect(categories.editable().map((c) => c.id)).toEqual([3, 4, 1]);
    expect(categories.items().filter(isOwn)).toHaveLength(2);
    expect([1, 2, 3, 4, 99].map((id) => categories.canEdit(id))).toEqual([
      true,
      false,
      true,
      true,
      true,
    ]);
  });
});
