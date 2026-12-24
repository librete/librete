import { Component, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonFooter } from '@ionic/angular/ion-footer';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonMenuButton } from '@ionic/angular/ion-menu-button';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { IonSpinner } from '@ionic/angular/ion-spinner';
import { IonTextarea } from '@ionic/angular/ion-textarea';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { AssistantService } from '../../core/assistant.service';
import { CategoriesStore, TasksStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { EmptyState } from '../../shared/empty-state';
import { ProposalCard } from './proposal-card';

/** The conversation with the assistant. Answers are plain text, never rendered as HTML. */
@Component({
  selector: 'app-assistant',
  imports: [
    IonButton,
    IonButtons,
    IonContent,
    IonFooter,
    IonHeader,
    IonIcon,
    IonMenuButton,
    IonRouterLink,
    IonSpinner,
    IonTextarea,
    IonTitle,
    IonToolbar,
    EmptyState,
    FormsModule,
    ProposalCard,
    RouterLink,
    TranslatePipe,
  ],
  templateUrl: './assistant.page.html',
  styleUrl: './assistant.page.scss',
})
export default class AssistantPage {
  protected readonly assistant = inject(AssistantService);
  private readonly categories = inject(CategoriesStore);
  private readonly tasks = inject(TasksStore);
  private readonly ui = inject(UiService);

  protected readonly text = signal('');
  protected readonly busy = signal(false);
  protected readonly loaded = signal(false);
  /** The server answers one request of a user at a time. */
  protected readonly waiting = computed(
    () => this.assistant.thinking() || this.assistant.reviewing(),
  );
  private readonly content = viewChild.required(IonContent);

  constructor() {
    effect(() => {
      this.assistant.messages();
      this.assistant.thinking();
      // After the new messages are rendered.
      untracked(() => setTimeout(() => void this.content().scrollToBottom(200)));
    });
  }

  async ionViewWillEnter() {
    // Names of the tasks and categories in the suggestions.
    void Promise.all([this.categories.load(), this.tasks.load()]).catch(() => undefined);
    try {
      await Promise.all([this.assistant.loadSettings(), this.assistant.loadMessages()]);
      this.loaded.set(true);
    } catch (error) {
      await this.ui.loadError(error);
    }
  }

  protected submit() {
    const text = this.text().trim();
    if (text) void this.send(text);
  }

  /** Enter sends, Shift+Enter starts a new line. */
  protected enter(event: Event) {
    if ((event as KeyboardEvent).shiftKey || (event as KeyboardEvent).isComposing) return;
    event.preventDefault();
    if (!this.busy() && !this.waiting()) this.submit();
  }

  protected async send(text: string) {
    this.busy.set(true);
    try {
      await this.assistant.send(text);
      this.text.set('');
    } catch (error) {
      await this.ui.error(error);
    } finally {
      this.busy.set(false);
    }
  }

  protected async forget(id: number) {
    try {
      await this.assistant.removeFact(id, true);
    } catch (error) {
      await this.ui.error(error);
    }
  }

  protected async clear() {
    const confirmed = await this.ui.confirm({
      header: 'assistant.clear.title',
      message: 'assistant.clear.message',
    });
    if (!confirmed) return;
    try {
      await this.assistant.clear();
    } catch (error) {
      await this.ui.error(error);
    }
  }
}
