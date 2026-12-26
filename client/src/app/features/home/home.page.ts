import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonCard } from '@ionic/angular/ion-card';
import { IonCardContent } from '@ionic/angular/ion-card-content';
import { IonCardHeader } from '@ionic/angular/ion-card-header';
import { IonCardTitle } from '@ionic/angular/ion-card-title';
import { IonCheckbox } from '@ionic/angular/ion-checkbox';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonList } from '@ionic/angular/ion-list';
import { IonMenuButton } from '@ionic/angular/ion-menu-button';
import { IonNote } from '@ionic/angular/ion-note';
import { IonRefresher } from '@ionic/angular/ion-refresher';
import { IonRefresherContent } from '@ionic/angular/ion-refresher-content';
import { IonRouterLink, IonRouterLinkWithHref } from '@ionic/angular/ion-router-link';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { AuthService } from '../../core/auth.service';
import { LanguageService } from '../../core/language.service';
import { Stats, Task } from '../../core/models';
import { StatsService } from '../../core/stats.service';
import {
  CategoriesStore,
  EventsStore,
  TasksStore,
  dueDate,
  isSeries,
  occurrenceKey,
} from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { ActivityChart, ChartSeries } from '../../shared/activity-chart';
import { InvitationsCard } from '../sharing/invitations-card';
import { DateTile } from '../../shared/date-tile';
import { ReviewCard } from '../assistant/review-card';
import { eventParams } from '../events/event-list.page';
import { LocalDatePipe, PeriodPipe } from '../../shared/local-date.pipe';
import { QuickAdd } from '../../shared/quick-add/quick-add';
import { TabBar } from '../../shared/tab-bar';
import { compareDue, isOverdue, toggleTask } from '../tasks/task-status';

const DAY = 24 * 60 * 60 * 1000;

@Component({
  selector: 'app-home',
  host: { '(document:visibilitychange)': 'onVisible()' },
  imports: [
    IonButton,
    IonButtons,
    IonCard,
    IonCardContent,
    IonCardHeader,
    IonCardTitle,
    IonCheckbox,
    IonContent,
    IonHeader,
    IonIcon,
    IonItem,
    IonLabel,
    IonList,
    IonMenuButton,
    IonNote,
    IonRefresher,
    IonRefresherContent,
    IonRouterLink,
    IonRouterLinkWithHref,
    IonTitle,
    IonToolbar,
    ActivityChart,
    InvitationsCard,
    DateTile,
    LocalDatePipe,
    PeriodPipe,
    QuickAdd,
    ReviewCard,
    RouterLink,
    TabBar,
    TranslatePipe,
  ],
  templateUrl: './home.page.html',
  styleUrl: './home.page.scss',
})
export default class HomePage {
  protected readonly auth = inject(AuthService);
  private readonly events = inject(EventsStore);
  private readonly tasks = inject(TasksStore);
  protected readonly categories = inject(CategoriesStore);
  private readonly statsService = inject(StatsService);
  private readonly translate = inject(TranslateService);
  private readonly language = inject(LanguageService);
  private readonly ui = inject(UiService);

  /** `?quick=1` (PWA shortcut) focuses the quick add field. */
  readonly quick = input<string>();

  /** Refreshed when the page is shown again: the app can stay open for days. */
  private readonly now = signal(new Date());
  protected readonly today = computed(() => this.now().toISOString());
  protected readonly stats = signal<Stats | null>(null);

  /** The next ongoing or future events, from the server (series rows are left out). */
  protected readonly upcomingEvents = this.events.watchQuery(
    eventParams('upcoming'),
    10,
    (event) => new Date(event.end_date) >= new Date(),
  );

  /** Stored upcoming events and the next occurrences of series, soonest first (five). */
  protected readonly occurrenceKey = occurrenceKey;
  protected readonly upcoming = computed(() => {
    this.now();
    const now = new Date();
    const stored = this.upcomingEvents.items().filter((event) => !isSeries(event));
    const repeated = this.events.occurrencesIn(now, new Date(now.getTime() + 60 * DAY));
    return [...stored, ...repeated]
      .filter((event) => new Date(event.end_date) >= now)
      .sort((a, b) => a.start_date.localeCompare(b.start_date))
      .slice(0, 5);
  });

  protected readonly openTasks = computed(() =>
    this.tasks
      .items()
      .filter((task) => task.status === 'active')
      .sort(compareDue)
      .slice(0, 5),
  );
  protected readonly dueDate = dueDate;
  protected readonly isOverdue = isOverdue;

  /** A new account has nothing to chart yet. */
  protected readonly hasActivity = computed(() =>
    this.chartSeries().some((series) => series.data.some((count) => count > 0)),
  );

  protected readonly chartLabels = computed(() => {
    const locale = this.language.current() === 'bg' ? 'bg-BG' : 'en-GB';
    const format = new Intl.DateTimeFormat(locale, { month: 'short' });
    return Array.from({ length: 12 }, (_, month) => format.format(new Date(2000, month, 1)));
  });

  protected readonly chartSeries = computed<ChartSeries[]>(() => {
    const stats = this.stats();
    this.language.current(); // re-translate labels when the language changes
    if (!stats) return [];
    return [
      {
        label: this.translate.instant('menu.events'),
        data: stats.monthly.events,
        color: 'var(--app-series-events)',
      },
      {
        label: this.translate.instant('menu.tasks'),
        data: stats.monthly.tasks,
        color: 'var(--app-series-tasks)',
      },
      {
        label: this.translate.instant('menu.notes'),
        data: stats.monthly.notes,
        color: 'var(--app-series-notes)',
      },
    ];
  });

  constructor() {
    void this.load();
  }

  ionViewWillEnter() {
    this.now.set(new Date());
  }

  protected onVisible() {
    if (document.visibilityState === 'visible') this.now.set(new Date());
  }

  async load(force = false) {
    try {
      const [stats] = await Promise.all([
        this.statsService.get(),
        this.upcomingEvents.setParams(eventParams('upcoming')),
        this.tasks.load(force),
        this.events.loadRepeating(force),
      ]);
      this.stats.set(stats);
    } catch (error) {
      await this.ui.loadError(error);
    }
  }

  protected finish(task: Task, event: Event) {
    event.stopPropagation();
    void toggleTask(task, this.tasks, this.ui);
  }

  async refresh(event: CustomEvent) {
    await this.load(true);
    await (event.target as HTMLIonRefresherElement).complete();
  }
}
