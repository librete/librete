import { Component, input, output, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonItemOption } from '@ionic/angular/ion-item-option';
import { IonItemOptions } from '@ionic/angular/ion-item-options';
import { IonItemSliding } from '@ionic/angular/ion-item-sliding';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { TranslatePipe } from '@ngx-translate/core';

import { SyncMarker } from '../core/sync-markers.service';

/**
 * A list row linking to `link`, with swipe actions to edit (`link`/edit) and delete, an
 * optional category colour (`--category-color` for the content) and a sync marker.
 */
@Component({
  selector: 'app-swipe-item',
  imports: [
    IonIcon,
    IonItem,
    IonItemOption,
    IonItemOptions,
    IonItemSliding,
    IonRouterLink,
    RouterLink,
    TranslatePipe,
  ],
  template: `
    <ion-item-sliding #sliding [disabled]="!editable()">
      <ion-item
        [routerLink]="link()"
        [button]="true"
        [detail]="false"
        [class.finished]="muted()"
        [class.colored]="!!color()"
        [style.--category-color]="color()"
      >
        <ng-content />
        @if (marker() === 'pending') {
          <ion-icon
            slot="end"
            name="cloud-upload-outline"
            color="medium"
            class="marker"
            [attr.aria-label]="'sync.marker.pending' | translate"
          />
        } @else if (marker() === 'conflict') {
          <ion-icon
            slot="end"
            name="warning-outline"
            color="warning"
            class="marker"
            [attr.aria-label]="'sync.marker.conflict' | translate"
          />
        }
      </ion-item>
      <ion-item-options side="end">
        <ion-item-option [routerLink]="editLink()" (click)="sliding.close()">
          <ion-icon
            slot="icon-only"
            name="create-outline"
            [attr.aria-label]="'common.edit' | translate"
          />
        </ion-item-option>
        <ion-item-option color="danger" (click)="onDelete()">
          <ion-icon
            slot="icon-only"
            name="trash-outline"
            [attr.aria-label]="'common.delete' | translate"
          />
        </ion-item-option>
      </ion-item-options>
    </ion-item-sliding>
  `,
  styles: `
    :host {
      display: block;
    }
    ion-item {
      --padding-top: 4px;
      --padding-bottom: 4px;
      --padding-end: 16px;
      --inner-padding-end: 0;
      --inner-border-width: 0 0 var(--row-line, 1px) 0;
    }
    .finished ::ng-deep h2 {
      text-decoration: line-through;
      color: var(--ion-color-medium);
    }
  `,
})
export class SwipeItem {
  readonly link = input.required<unknown[]>();
  readonly muted = input(false);
  /** Category colour (`#rrggbb`), for the content to use. */
  readonly color = input<string | null>(null);
  /** Not synced yet / conflict. */
  readonly marker = input<SyncMarker>(null);
  /** Offers the swipe actions. */
  readonly editable = input(true);
  readonly delete = output<void>();
  private readonly sliding = viewChild.required(IonItemSliding);

  protected editLink() {
    return [...this.link(), 'edit'];
  }

  protected async onDelete() {
    await this.sliding().close();
    this.delete.emit();
  }
}
