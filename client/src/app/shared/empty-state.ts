import { Component, input } from '@angular/core';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonText } from '@ionic/angular/ion-text';
import { TranslatePipe } from '@ngx-translate/core';

@Component({
  selector: 'app-empty-state',
  imports: [IonIcon, IonText, TranslatePipe],
  template: `
    <div class="empty">
      <span class="icon"><ion-icon [name]="icon()" aria-hidden="true" /></span>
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
    .icon {
      display: inline-grid;
      place-items: center;
      width: 72px;
      height: 72px;
      border-radius: 24px;
      background: rgba(var(--ion-color-primary-rgb), 0.1);
      color: var(--ion-color-primary);
      font-size: 32px;
    }
    p {
      max-width: 36ch;
      margin: 16px auto;
    }
  `,
})
export class EmptyState {
  readonly icon = input('file-tray-outline');
  readonly message = input.required<string>();
}
