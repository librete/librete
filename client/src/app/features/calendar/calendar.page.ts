import { DOCUMENT } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Preferences } from '@capacitor/preferences';
import {
  CalendarOptions,
  DateClickInfo,
  DatesSetInfo,
  EventClickInfo,
  EventDropInfo,
  EventInput,
  EventResizeDoneInfo,
  FullCalendarComponent,
  FullCalendarModule,
} from '@fullcalendar/angular';
import dayGridPlugin from '@fullcalendar/angular/daygrid';
import interactionPlugin from '@fullcalendar/angular/interaction';
import listPlugin from '@fullcalendar/angular/list';
import classicTheme from '@fullcalendar/angular/themes/classic';
import timeGridPlugin from '@fullcalendar/angular/timegrid';
import bgLocale from 'fullcalendar/locales/bg';
import enGbLocale from 'fullcalendar/locales/en-gb';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonFab } from '@ionic/angular/ion-fab';
import { IonFabButton } from '@ionic/angular/ion-fab-button';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonMenuButton } from '@ionic/angular/ion-menu-button';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { IonSegment } from '@ionic/angular/ion-segment';
import { IonSegmentButton } from '@ionic/angular/ion-segment-button';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { LanguageService } from '../../core/language.service';
import { CategoriesStore, EventsStore, TasksStore, isSeries } from '../../core/stores';
import { SyncMarkers } from '../../core/sync-markers.service';
import { UiService } from '../../core/ui.service';
import { TabBar } from '../../shared/tab-bar';
import {
  CALENDAR_VIEWS,
  CalendarViewName,
  EntryRef,
  RANGE_PAGE_SIZE,
  defaultView,
  eventEntry,
  loadRange,
  loadRemainingPages,
  overlapsRange,
  rangeParams,
  rescheduleEvent,
  slotStart,
  taskEntry,
  viewName,
} from './calendar-data';

const PREFERENCES_KEY = 'calendar';
/** The style bundle built from angular.json's `calendar` styles (not injected at start-up). */
const STYLE_BUNDLE = 'calendar';

interface SavedState {
  view?: string;
  date?: string;
  tasks?: boolean;
}

/** Loads the calendar's stylesheet (a separate bundle, see angular.json) once. */
let stylesheet: Promise<void> | null = null;
function loadStylesheet(document: Document): Promise<void> {
  stylesheet ??= new Promise<void>((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = `${STYLE_BUNDLE}.css`;
    link.onload = () => resolve();
    link.onerror = () => resolve(); // Still usable unstyled (e.g. offline without a cache).
    document.head.appendChild(link);
  });
  return stylesheet;
}

/**
 * Month, week, day and agenda views of the events (FullCalendar, loaded with this route).
 * Each visible range is one server-side query (every page), which falls back to the events
 * stored on the device while the server is unreachable. Tap an empty slot to add an event
 * there, tap an entry to open it, drag or resize an event to reschedule it.
 */
@Component({
  selector: 'app-calendar',
  imports: [
    FullCalendarModule,
    IonButton,
    IonButtons,
    IonContent,
    IonFab,
    IonFabButton,
    IonHeader,
    IonIcon,
    IonLabel,
    IonMenuButton,
    IonRouterLink,
    IonSegment,
    IonSegmentButton,
    IonTitle,
    IonToolbar,
    RouterLink,
    TabBar,
    TranslatePipe,
  ],
  templateUrl: './calendar.page.html',
  styleUrl: './calendar.page.scss',
})
export default class CalendarPage {
  private readonly events = inject(EventsStore);
  private readonly tasks = inject(TasksStore);
  private readonly categories = inject(CategoriesStore);
  private readonly markers = inject(SyncMarkers);
  private readonly language = inject(LanguageService);
  private readonly router = inject(Router);
  private readonly ui = inject(UiService);
  private readonly document = inject(DOCUMENT);

  protected readonly views = Object.keys(CALENDAR_VIEWS) as CalendarViewName[];
  protected readonly ready = signal(false);
  protected readonly view = signal<CalendarViewName>('month');
  protected readonly title = signal('');
  protected readonly showTasks = signal(false);
  private readonly range = signal({ start: new Date(), end: new Date() });
  private readonly calendar = viewChild(FullCalendarComponent);
  private initial: { view: string; date?: string } = { view: CALENDAR_VIEWS.month };
  private loadingRange = false;

  /** The events of the visible range; follows local edits, creates and deletes. */
  protected readonly query = this.events.watchQuery(
    rangeParams(new Date(), new Date()),
    RANGE_PAGE_SIZE,
    (event) => overlapsRange(event, this.range().start, this.range().end),
  );

  protected readonly entries = computed<EventInput[]>(() => {
    const categories = this.categories.byId();
    const { start, end } = this.range();
    const stored = this.query.items().filter((event) => !isSeries(event));
    const events = [...stored, ...this.events.occurrencesIn(start, end)].map((event) =>
      eventEntry(event, categories.get(event.category), this.markers.marker('events', event.id)),
    );
    if (!this.showTasks()) return events;
    const tasks = this.tasks
      .items()
      .filter((task) => overlapsRange(task, start, end))
      .map((task) => taskEntry(task, categories.get(task.category)))
      .filter((entry): entry is EventInput => entry !== null);
    return [...events, ...tasks];
  });

  /** Short, as the title shares a phone's top bar with buttons; no year on the narrowest. */
  private readonly titleFormat: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'short',
    ...(window.innerWidth > 400 && { year: 'numeric' as const }),
  };

  protected readonly options = computed<CalendarOptions>(() => ({
    plugins: [classicTheme, dayGridPlugin, timeGridPlugin, listPlugin, interactionPlugin],
    initialView: this.initial.view,
    initialDate: this.initial.date,
    locale: this.language.current() === 'bg' ? bgLocale : enGbLocale,
    firstDay: 1,
    headerToolbar: false,
    views: {
      timeGrid: { titleFormat: this.titleFormat },
      list: { titleFormat: this.titleFormat },
    },
    height: '100%',
    nowIndicator: true,
    dayMaxEvents: true,
    editable: true,
    longPressDelay: 400,
    scrollTime: '08:00:00',
    datesSet: this.onDatesSet,
    dateClick: this.onDateClick,
    eventClick: this.onEventClick,
    eventDrop: this.onEventMoved,
    eventResize: this.onEventMoved,
  }));

  constructor() {
    void this.init();
    this.categories.load().catch((error) => this.ui.loadError(error));
    // The store reloads only the first page of its queries (after a create online, on
    // reconnect, or when another tab changed data): load the rest of the range.
    effect(() => {
      if (this.query.hasMore() && !this.loadingRange) {
        untracked(() => void loadRemainingPages(this.query).catch((e) => this.ui.loadError(e)));
      }
    });
    effect(() => {
      if (this.showTasks()) {
        untracked(() => void this.tasks.load().catch((error) => this.ui.loadError(error)));
      }
    });
    // The range title is formatted in the UI language.
    effect(() => {
      this.language.current();
      untracked(() => setTimeout(() => this.updateTitle()));
    });
  }

  private async init() {
    const [saved] = await Promise.all([this.restore(), loadStylesheet(this.document)]);
    const view = saved.view && viewName(saved.view) ? saved.view : defaultView(window.innerWidth);
    this.initial = { view, date: saved.date };
    this.view.set(viewName(view) ?? 'month');
    this.showTasks.set(!!saved.tasks);
    this.ready.set(true);
  }

  private async restore(): Promise<SavedState> {
    try {
      const { value } = await Preferences.get({ key: PREFERENCES_KEY });
      return value ? (JSON.parse(value) as SavedState) : {};
    } catch {
      return {};
    }
  }

  private save() {
    const api = this.calendar()?.getApi();
    if (!api) return;
    const state: SavedState = {
      view: api.view.type,
      date: api.getDate().toISOString(),
      tasks: this.showTasks(),
    };
    void Preferences.set({ key: PREFERENCES_KEY, value: JSON.stringify(state) }).catch(
      () => undefined,
    );
  }

  private updateTitle() {
    const api = this.calendar()?.getApi();
    if (api) this.title.set(api.view.title);
  }

  // Toolbar

  protected today() {
    this.calendar()?.getApi().today();
  }

  protected previous() {
    this.calendar()?.getApi().prev();
  }

  protected next() {
    this.calendar()?.getApi().next();
  }

  protected changeView(name: CalendarViewName) {
    if (!CALENDAR_VIEWS[name]) return;
    this.calendar()?.getApi().changeView(CALENDAR_VIEWS[name]);
  }

  protected toggleTasks() {
    this.showTasks.update((show) => !show);
    this.save();
  }

  // FullCalendar callbacks (arrow functions: they are passed in the options)

  private readonly onDatesSet = (info: DatesSetInfo) => {
    this.range.set({ start: info.start, end: info.end });
    this.view.set(viewName(info.view.type) ?? 'month');
    this.title.set(info.view.title);
    this.save();
    this.loadingRange = true;
    Promise.all([loadRange(this.query, info.start, info.end), this.events.loadRepeating()])
      .catch((error) => this.ui.loadError(error))
      .finally(() => (this.loadingRange = false));
  };

  private readonly onDateClick = (info: DateClickInfo) => {
    const start = slotStart(info.date, info.allDay);
    void this.router.navigate(['/events/new'], { queryParams: { start: start.toISOString() } });
  };

  private readonly onEventClick = (info: EventClickInfo) => {
    info.jsEvent.preventDefault();
    const ref = info.event.extendedProps as EntryRef;
    void this.router.navigate(
      [`/${ref.kind}`, ref.id],
      ref.occurrence ? { queryParams: { occurrence: ref.occurrence } } : {},
    );
  };

  private readonly onEventMoved = async (info: EventDropInfo | EventResizeDoneInfo) => {
    const ref = info.event.extendedProps as EntryRef;
    const start = info.event.start;
    if (ref.kind !== 'events' || !start) {
      info.revert();
      return;
    }
    try {
      await rescheduleEvent(this.events, ref.id, start, info.event.end);
      void this.ui.saved();
    } catch (error) {
      info.revert();
      await this.ui.error(error);
    }
  };
}
