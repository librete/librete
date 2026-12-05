import { Component, input } from '@angular/core';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonText } from '@ionic/angular/ion-text';
import { TranslatePipe } from '@ngx-translate/core';

@Component({
  selector: 'app-empty-state',
  imports: [IonIcon, IonText, TranslatePipe],
  template: `
    <div class="empty">
      <ion-icon [name]="icon()" aria-hidden="true" />
      <ion-text color="medium">
        <p>{{ message() | translate }}</p>
      </ion-text>
      <ng-content />
    </div>
  `,
  styles: `
    .empty {
      text-align: center;
      padding: 48px 24px;
    }
    ion-icon {
      font-size: 64px;
      color: var(--ion-color-medium);
    }
  `,
})
export class EmptyState {
  readonly icon = input('file-tray-outline');
  readonly message = input.required<string>();
}
