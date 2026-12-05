import { Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonIcon } from '@ionic/angular/ion-icon';
import { TranslatePipe } from '@ngx-translate/core';

import { OutboxPath } from '../core/outbox.service';
import { SyncMarkers } from '../core/sync-markers.service';

/** On detail pages: "Not synced yet" or "Conflict: resolve on the Sync page". */
@Component({
  selector: 'app-sync-marker-note',
  imports: [IonIcon, RouterLink, TranslatePipe],
  template: `
    @switch (markers.marker(path(), id())) {
      @case ('pending') {
        <p class="note">
          <ion-icon name="cloud-upload-outline" aria-hidden="true" />
          {{ 'sync.marker.pending' | translate }}
        </p>
      }
      @case ('conflict') {
        <p class="note conflict">
          <ion-icon name="warning-outline" aria-hidden="true" />
          {{ 'sync.marker.conflict' | translate }}
          <a routerLink="/sync">{{ 'sync.marker.resolve' | translate }}</a>
        </p>
      }
    }
  `,
  styles: `
    .note {
      display: flex;
      align-items: center;
      gap: 6px;
      color: var(--ion-color-medium);
      font-size: 0.9rem;
      margin: 0 0 12px;
    }
    .conflict {
      color: var(--ion-color-warning-shade);
    }
  `,
})
export class SyncMarkerNote {
  protected readonly markers = inject(SyncMarkers);
  readonly path = input.required<OutboxPath>();
  readonly id = input.required<number>();
}
