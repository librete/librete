import { HttpClient, HttpContext } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { IonBackButton } from '@ionic/angular/ion-back-button';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonList } from '@ionic/angular/ion-list';
import { IonNote } from '@ionic/angular/ion-note';
import { IonSelect } from '@ionic/angular/ion-select';
import { IonSelectOption } from '@ionic/angular/ion-select-option';
import { IonSpinner } from '@ionic/angular/ion-spinner';
import { IonText } from '@ionic/angular/ion-text';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';

import { LONGER_TIMEOUT } from '../../core/auth.interceptor';
import { parseServerErrors } from '../../core/server-errors';
import { CategoriesStore } from '../../core/stores';
import { SyncService } from '../../core/sync.service';
import { UiService } from '../../core/ui.service';
import { DateTile } from '../../shared/date-tile';
import { PeriodPipe } from '../../shared/local-date.pipe';
import { RepeatRulePipe } from '../../shared/repeat/repeat-rule.pipe';

/** What the server found in the file; dates are null when they can't be read. */
export interface ImportResult {
  events: {
    name: string;
    start_date: string | null;
    end_date: string | null;
    location: string;
    recurrence: string | null;
    status: 'new' | 'existing' | 'skipped';
  }[];
  new: number;
  existing: number;
  skipped: number;
}

/** The server's limit. */
const MAX_BYTES = 2 * 1024 * 1024;
/** The server gives up after 25 seconds. */
const TIMEOUT_MS = 40_000;

/** Imports the events of an .ics file: choose it, check what it contains, import. Online only. */
@Component({
  selector: 'app-import',
  imports: [
    IonBackButton,
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonIcon,
    IonItem,
    IonLabel,
    IonList,
    IonNote,
    IonSelect,
    IonSelectOption,
    IonSpinner,
    IonText,
    IonTitle,
    IonToolbar,
    DateTile,
    PeriodPipe,
    RepeatRulePipe,
    TranslatePipe,
  ],
  templateUrl: './import.page.html',
  styleUrls: ['../form-page.scss', './import.page.scss'],
})
export default class ImportPage {
  private readonly store = inject(CategoriesStore);
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly sync = inject(SyncService);
  private readonly ui = inject(UiService);

  private ics = '';
  protected readonly fileName = signal('');
  protected readonly preview = signal<ImportResult | null>(null);
  /** Messages (translation keys or the server's text) about the chosen file. */
  protected readonly errors = signal<string[]>([]);
  protected readonly reading = signal(false);
  protected readonly importing = signal(false);
  private readonly chosen = signal<number | null>(null);
  /** Own ones only; the server doesn't know those created offline yet (negative ids). */
  protected readonly categories = computed(() => this.store.own().filter(({ id }) => id > 0));
  protected readonly category = computed(() => this.chosen() ?? this.categories()[0]?.id ?? null);
  protected readonly total = computed(() => {
    const preview = this.preview();
    return preview ? preview.new + preview.existing + preview.skipped : 0;
  });

  constructor() {
    this.store.load().catch((error) => this.ui.loadError(error));
  }

  protected choose(category: number) {
    this.chosen.set(category);
  }

  protected async open(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = ''; // so that choosing the same file again counts as a change
    if (!file) return;
    this.preview.set(null);
    this.errors.set([]);
    this.fileName.set(file.name);
    if (file.size > MAX_BYTES) {
      this.errors.set(['import.tooLarge']);
      return;
    }
    this.reading.set(true);
    try {
      this.ics = await file.text();
      this.preview.set(await this.send({ dry_run: true }));
    } catch (error) {
      const { fields, general } = parseServerErrors(error);
      this.errors.set([...general, ...Object.values(fields).flat()]);
    } finally {
      this.reading.set(false);
    }
  }

  protected async import() {
    this.importing.set(true);
    try {
      const result = await this.send({ category: this.category() });
      // The new events arrive like changes made on another device.
      await this.sync.sync();
      await this.ui.toast('import.done', { count: result.new });
      await this.router.navigateByUrl('/events', { replaceUrl: true });
    } catch (error) {
      await this.ui.error(error);
    } finally {
      this.importing.set(false);
    }
  }

  private send(options: { dry_run: true } | { category: number | null }): Promise<ImportResult> {
    return firstValueFrom(
      this.http.post<ImportResult>(
        '/api/events/import/',
        { ics: this.ics, ...options },
        { context: new HttpContext().set(LONGER_TIMEOUT, TIMEOUT_MS) },
      ),
    );
  }
}
