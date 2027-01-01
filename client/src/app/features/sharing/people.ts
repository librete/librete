import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { IonButton } from '@ionic/angular/ion-button';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonInput } from '@ionic/angular/ion-input';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonList } from '@ionic/angular/ion-list';
import { IonListHeader } from '@ionic/angular/ion-list-header';
import { IonNote } from '@ionic/angular/ion-note';
import { IonSelect } from '@ionic/angular/ion-select';
import { IonSelectOption } from '@ionic/angular/ion-select-option';
import { IonToggle } from '@ionic/angular/ion-toggle';
import { TranslatePipe } from '@ngx-translate/core';

import { ConnectivityService } from '../../core/connectivity.service';
import { Category } from '../../core/models';
import { applyServerErrors } from '../../core/server-errors';
import { Share, ShareRole, SharingService } from '../../core/sharing.service';
import { isOwn } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { FormError } from '../../shared/form-error';

/**
 * The people a category is shared with. Its owner invites and removes them and sets their role;
 * a member can mute its reminders and leave.
 */
@Component({
  selector: 'app-people',
  imports: [
    IonButton,
    IonIcon,
    IonInput,
    IonItem,
    IonLabel,
    IonList,
    IonListHeader,
    IonNote,
    IonSelect,
    IonSelectOption,
    IonToggle,
    FormError,
    ReactiveFormsModule,
    TranslatePipe,
  ],
  styles: `
    /* A card like the sections of the settings, apart from the category's items. */
    :host {
      display: block;
      margin-top: 32px;
      padding: 16px;
      border: 1px solid var(--app-line);
      border-radius: var(--app-radius);
    }
    ion-list {
      padding: 0;
    }
    ion-list-header {
      min-height: 0;
      padding-inline-start: 0;
    }
    ion-list-header ion-label {
      margin: 0 0 4px;
    }
    ion-item {
      --padding-start: 0;
      --inner-padding-end: 0;
    }
    form {
      display: grid;
      gap: 8px;
      margin-top: 8px;
    }
    .leave {
      --padding-start: 0;
      margin-inline: 0;
    }
    /* Not outside the button, which would cut it off. */
    .leave ion-icon {
      margin-inline-start: 0;
    }
    .share ion-label {
      flex: 1 1 0;
      min-width: 0;
    }
    .share :is(h3, p) {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .role {
      flex: none;
      width: auto;
    }
    .share [slot='end'] {
      margin-inline: 4px 0;
    }
  `,
  template: `
    <ion-list lines="none">
      <ion-list-header>
        <ion-label>{{ 'sharing.title' | translate }}</ion-label>
      </ion-list-header>

      @if (category().owner; as owner) {
        <ion-item>
          <ion-icon slot="start" name="person-outline" aria-hidden="true" />
          <ion-label>{{ owner.name }}</ion-label>
          <ion-note slot="end">{{ 'sharing.owner' | translate }}</ion-note>
        </ion-item>
      }
      @for (share of shares(); track share.id) {
        <ion-item class="share">
          <ion-icon
            slot="start"
            [name]="share.accepted ? 'person-outline' : 'mail-outline'"
            aria-hidden="true"
          />
          <ion-label>
            <h3>
              {{ share.name || share.email || ('sharing.someone' | translate) }}
              @if (share.is_me) {
                ({{ 'sharing.you' | translate }})
              }
            </h3>
            @if (share.name && share.email) {
              <p>{{ share.email }}</p>
            }
            @if (!share.accepted) {
              <p>{{ 'sharing.waiting' | translate }}</p>
            }
          </ion-label>
          @if (own()) {
            <ion-select
              slot="end"
              class="role"
              interface="popover"
              [attr.aria-label]="'sharing.role' | translate"
              [value]="share.role"
              [disabled]="busy()"
              (ionChange)="setRole(share, $any($event).detail.value)"
            >
              <ion-select-option value="viewer">{{
                'sharing.roles.viewer' | translate
              }}</ion-select-option>
              <ion-select-option value="editor">{{
                'sharing.roles.editor' | translate
              }}</ion-select-option>
            </ion-select>
            <ion-button
              slot="end"
              fill="clear"
              color="danger"
              [disabled]="busy()"
              [attr.aria-label]="'sharing.remove.confirm' | translate"
              (click)="remove(share)"
            >
              <ion-icon slot="icon-only" name="trash-outline" />
            </ion-button>
          } @else {
            <ion-note slot="end">{{ 'sharing.roles.' + share.role | translate }}</ion-note>
          }
        </ion-item>
      }
      @if (own() && loaded() && !shares().length) {
        <ion-item>
          <ion-note>{{ 'sharing.nobody' | translate }}</ion-note>
        </ion-item>
      }
      @if (!connectivity.reachable()) {
        <ion-item>
          <ion-note>{{ 'sharing.offline' | translate }}</ion-note>
        </ion-item>
      }
      @if (me()) {
        <ion-item>
          <ion-toggle
            [checked]="!category().muted"
            [disabled]="busy()"
            (ionChange)="setMuted(!$any($event).detail.checked)"
          >
            {{ 'sharing.reminders' | translate }}
          </ion-toggle>
        </ion-item>
      }
    </ion-list>

    @if (own() && connectivity.reachable()) {
      <form [formGroup]="form" (ngSubmit)="invite()" novalidate>
        <ion-input
          formControlName="recipient"
          type="text"
          inputmode="email"
          autocapitalize="off"
          fill="outline"
          labelPlacement="floating"
          [label]="'sharing.recipient' | translate"
        />
        <app-form-error [control]="form.controls.recipient" [submitted]="submitted()" />
        <ion-select
          formControlName="role"
          fill="outline"
          labelPlacement="floating"
          interface="popover"
          [label]="'sharing.role' | translate"
        >
          <ion-select-option value="viewer">{{
            'sharing.roles.viewer' | translate
          }}</ion-select-option>
          <ion-select-option value="editor">{{
            'sharing.roles.editor' | translate
          }}</ion-select-option>
        </ion-select>
        <ion-button type="submit" fill="outline" [disabled]="busy()">
          <ion-icon slot="start" name="person-add-outline" />
          {{ 'sharing.invite' | translate }}
        </ion-button>
      </form>
    }
    @if (me(); as share) {
      <ion-button
        class="leave"
        fill="clear"
        color="danger"
        [disabled]="busy()"
        (click)="remove(share)"
      >
        <ion-icon slot="start" name="log-out-outline" />
        {{ 'sharing.leave.confirm' | translate }}
      </ion-button>
    }
  `,
})
export class People {
  private readonly sharing = inject(SharingService);
  protected readonly connectivity = inject(ConnectivityService);
  private readonly router = inject(Router);
  private readonly ui = inject(UiService);

  readonly category = input.required<Category>();

  protected readonly shares = signal<Share[]>([]);
  protected readonly loaded = signal(false);
  protected readonly busy = signal(false);
  protected readonly submitted = signal(false);
  protected readonly own = computed(() => isOwn(this.category()));
  protected readonly me = computed(() => this.shares().find((share) => share.is_me));
  private readonly id = computed(() => this.category().id);

  protected readonly form = inject(FormBuilder).nonNullable.group({
    recipient: ['', Validators.required],
    role: ['editor' as ShareRole],
  });

  constructor() {
    effect(() => {
      const id = this.id();
      if (this.connectivity.reachable()) untracked(() => void this.load(id));
    });
  }

  private async load(id: number) {
    try {
      const shares = await this.sharing.shares(id);
      if (id !== this.id()) return;
      this.shares.set(shares);
      this.loaded.set(true);
    } catch (error) {
      await this.ui.loadError(error);
    }
  }

  protected async invite() {
    this.submitted.set(true);
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const { recipient, role } = this.form.getRawValue();
    this.busy.set(true);
    try {
      const share = await this.sharing.invite(this.id(), recipient.trim(), role);
      this.shares.update((shares) => [...shares, share]);
      this.submitted.set(false);
      this.form.reset({ recipient: '', role });
      await this.ui.toast('sharing.invited');
    } catch (error) {
      const messages = applyServerErrors(this.form, error);
      if (messages.length) await this.ui.error(error, messages);
    } finally {
      this.busy.set(false);
    }
  }

  protected setRole(share: Share, role: ShareRole) {
    if (role === share.role) return;
    void this.run(async () => {
      const updated = await this.sharing.update(this.id(), share, { role });
      this.shares.update((list) => list.map((item) => (item.id === share.id ? updated : item)));
    });
  }

  protected setMuted(muted: boolean) {
    const me = this.me();
    if (!me || muted === !!this.category().muted) return;
    void this.run(() => this.sharing.update(this.id(), me, { muted }));
  }

  protected async remove(share: Share) {
    const name = share.name || share.email || this.ui.translate('sharing.someone');
    const key = share.is_me ? 'leave' : 'remove';
    const confirmed = await this.ui.confirm({
      header: `sharing.${key}.title`,
      message: `sharing.${key}.message`,
      confirm: `sharing.${key}.confirm`,
      params: { name, category: this.category().name },
    });
    if (!confirmed) return;
    await this.run(async () => {
      // Leaving removes the category from this device, and this component with it.
      if (share.is_me) await this.router.navigateByUrl('/categories', { replaceUrl: true });
      await this.sharing.remove(this.id(), share);
      this.shares.update((list) => list.filter((item) => item.id !== share.id));
    });
  }

  private async run(change: () => Promise<unknown>) {
    this.busy.set(true);
    try {
      await change();
    } catch (error) {
      await this.ui.error(error);
      await this.load(this.id());
    } finally {
      this.busy.set(false);
    }
  }
}
