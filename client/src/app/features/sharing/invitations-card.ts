import { Component, inject, signal } from '@angular/core';
import { IonButton } from '@ionic/angular/ion-button';
import { IonCard } from '@ionic/angular/ion-card';
import { IonCardContent } from '@ionic/angular/ion-card-content';
import { IonCardHeader } from '@ionic/angular/ion-card-header';
import { IonCardTitle } from '@ionic/angular/ion-card-title';
import { TranslatePipe } from '@ngx-translate/core';

import { Invitation, SharingService } from '../../core/sharing.service';
import { UiService } from '../../core/ui.service';

/** Invitations to other people's categories; nothing when there are none. */
@Component({
  selector: 'app-invitations-card',
  imports: [IonButton, IonCard, IonCardContent, IonCardHeader, IonCardTitle, TranslatePipe],
  styles: `
    p {
      margin: 0 0 4px;
    }
    .actions {
      display: flex;
      gap: 8px;
    }
  `,
  template: `
    @for (invitation of sharing.invitations(); track invitation.id) {
      <ion-card>
        <ion-card-header>
          <ion-card-title>{{
            'sharing.invitation.title' | translate: { category: invitation.category_name }
          }}</ion-card-title>
        </ion-card-header>
        <ion-card-content>
          <p>
            {{ 'sharing.invitation.from' | translate: invitation.invited_by }}
            {{ 'sharing.can.' + invitation.role | translate }}
          </p>
          <div class="actions">
            <ion-button size="small" [disabled]="busy()" (click)="answer(invitation, 'accept')">
              {{ 'sharing.invitation.accept' | translate }}
            </ion-button>
            <ion-button
              size="small"
              fill="clear"
              [disabled]="busy()"
              (click)="answer(invitation, 'decline')"
            >
              {{ 'sharing.invitation.decline' | translate }}
            </ion-button>
          </div>
        </ion-card-content>
      </ion-card>
    }
  `,
})
export class InvitationsCard {
  protected readonly sharing = inject(SharingService);
  private readonly ui = inject(UiService);
  protected readonly busy = signal(false);

  protected async answer(invitation: Invitation, answer: 'accept' | 'decline') {
    this.busy.set(true);
    try {
      await this.sharing.answer(invitation, answer);
      if (answer === 'accept') {
        await this.ui.toast('sharing.invitation.accepted', { category: invitation.category_name });
      }
    } catch (error) {
      await this.ui.error(error);
      // It may have been withdrawn.
      await this.sharing.loadInvitations().catch(() => undefined);
    } finally {
      this.busy.set(false);
    }
  }
}
