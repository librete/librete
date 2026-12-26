import {
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonBadge } from '@ionic/angular/ion-badge';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonList } from '@ionic/angular/ion-list';
import { IonListHeader } from '@ionic/angular/ion-list-header';
import { IonMenuButton } from '@ionic/angular/ion-menu-button';
import { IonProgressBar } from '@ionic/angular/ion-progress-bar';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { IonSearchbar } from '@ionic/angular/ion-searchbar';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { Category } from '../../core/models';
import {
  MIN_QUERY_LENGTH,
  SEARCH_TYPES,
  SearchResults,
  SearchService,
  SearchType,
} from '../../core/search.service';
import { CategoriesStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { categoryColor } from '../../shared/colors';
import { plainText } from '../../shared/excerpt.pipe';
import { Highlight, excerpt } from '../../shared/highlight';
import { LocalDatePipe } from '../../shared/local-date.pipe';

/** "Show more" loads up to this many results of one type. */
const MORE_LIMIT = 50;

const ICONS: Record<SearchType, string> = {
  events: 'calendar-outline',
  notes: 'document-text-outline',
  tasks: 'checkbox-outline',
  categories: 'folder-outline',
};

interface Row {
  id: number;
  link: unknown[];
  icon: string;
  title: string;
  /** Date shown under the title (events: start, tasks: start or due date). */
  date: string | null;
  /** Location, text or description around the match. */
  snippet: string;
  color: string | null;
  finished: boolean;
}

interface Group {
  type: SearchType;
  count: number;
  rows: Row[];
}

/**
 * Global search over events, notes, tasks and categories, grouped by type with the matches
 * highlighted. Searches on the server, or on this device while it is unreachable.
 */
@Component({
  selector: 'app-search',
  imports: [
    IonBadge,
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonIcon,
    IonItem,
    IonLabel,
    IonList,
    IonListHeader,
    IonMenuButton,
    IonProgressBar,
    IonRouterLink,
    IonSearchbar,
    IonTitle,
    IonToolbar,
    Highlight,
    LocalDatePipe,
    RouterLink,
    TranslatePipe,
  ],
  templateUrl: './search.page.html',
  styleUrl: './search.page.scss',
})
export default class SearchPage {
  private readonly search = inject(SearchService);
  private readonly categories = inject(CategoriesStore);
  private readonly ui = inject(UiService);

  /** Optional `?q=` query parameter: search right away. */
  readonly q = input<string>();

  protected readonly minLength = MIN_QUERY_LENGTH;
  protected readonly query = signal('');
  protected readonly results = signal<SearchResults | null>(null);
  protected readonly loading = signal(false);
  protected readonly tooShort = computed(() => this.query().trim().length < MIN_QUERY_LENGTH);
  /** The query the shown results are for (highlighting follows the results, not typing). */
  protected readonly shownQuery = computed(() => this.results()?.query ?? '');
  protected readonly empty = computed(() => {
    const results = this.results();
    return !!results && SEARCH_TYPES.every((type) => results.items[type].length === 0);
  });
  protected readonly groups = computed<Group[]>(() => {
    const results = this.results();
    if (!results) return [];
    const categories = this.categories.byId();
    const q = results.query;
    const colorOf = (id: number) => categoryColor(categories.get(id));
    const row = (type: SearchType, id: number, rest: Partial<Row>): Row => ({
      id,
      link: [`/${type}`, id],
      icon: ICONS[type],
      title: '',
      date: null,
      snippet: '',
      color: null,
      finished: false,
      ...rest,
    });
    const rows: Record<SearchType, Row[]> = {
      events: results.items.events.map((event) =>
        row('events', event.id, {
          title: event.name,
          date: event.start_date,
          snippet: [event.location, excerpt(event.description, q)].filter(Boolean).join(' · '),
          color: colorOf(event.category),
        }),
      ),
      notes: results.items.notes.map((note) =>
        row('notes', note.id, {
          title: note.name,
          snippet: excerpt(plainText(note.text), q),
          color: colorOf(note.category),
        }),
      ),
      tasks: results.items.tasks.map((task) =>
        row('tasks', task.id, {
          title: task.name,
          date: task.start_date ?? task.end_date,
          snippet: excerpt(task.description, q),
          color: colorOf(task.category),
          icon: task.status === 'finished' ? 'checkmark-circle' : 'ellipse-outline',
          finished: task.status === 'finished',
        }),
      ),
      categories: results.items.categories.map((category: Category) =>
        row('categories', category.id, {
          title: category.name,
          snippet: excerpt(category.description, q),
          color: categoryColor(category),
        }),
      ),
    };
    return SEARCH_TYPES.filter((type) => rows[type].length).map((type) => ({
      type,
      count: Math.max(results.counts[type], rows[type].length),
      rows: rows[type],
    }));
  });

  private readonly searchbar = viewChild(IonSearchbar);
  /** Ignores answers to superseded searches. */
  private generation = 0;

  constructor() {
    // Category names and colours of the results (from the device when offline).
    this.categories.load().catch((error) => this.ui.loadError(error));
    effect(() => {
      const q = this.q();
      if (q) untracked(() => this.setQuery(q));
    });
  }

  ionViewDidEnter() {
    void this.searchbar()?.setFocus();
  }

  protected setQuery(value: string) {
    this.query.set(value);
    void this.run();
  }

  private async run() {
    const generation = ++this.generation;
    const query = this.query();
    if (query.trim().length < MIN_QUERY_LENGTH) {
      this.results.set(null);
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    try {
      const results = await this.search.search(query);
      if (generation === this.generation) this.results.set(results);
    } catch (error) {
      if (generation === this.generation) await this.ui.error(error);
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }

  protected async showMore(type: SearchType) {
    const current = this.results();
    if (!current) return;
    const generation = this.generation;
    try {
      const more = await this.search.search(current.query, { types: [type], limit: MORE_LIMIT });
      if (!more || generation !== this.generation) return;
      this.results.update((results) =>
        results
          ? {
              ...results,
              items: { ...results.items, [type]: more.items[type] },
              counts: { ...results.counts, [type]: more.counts[type] },
            }
          : results,
      );
    } catch (error) {
      await this.ui.error(error);
    }
  }
}
