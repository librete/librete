import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { AuthService } from './auth.service';
import { CalendarEvent, Entity, Note, Page, Task } from './models';
import { CategoriesStore, EventsStore, NotesStore, TasksStore, statusChange } from './stores';

export type RunStatus = 'queued' | 'running' | 'done' | 'failed';
export type RunError = '' | 'configuration' | 'quota' | 'timeout' | 'unavailable' | 'answer';
export type ProposalAction =
  'create_task' | 'update_task' | 'complete_task' | 'create_event' | 'create_note';
export type ProposalStatus = 'pending' | 'accepted' | 'dismissed';

export interface AssistantBackend {
  name: string;
  label: string;
  /** Who receives the data: a company's name, or `self` for Librete's own server. */
  operator: string;
}

/** A town for the weather forecast, with a rounded position. */
export interface Place {
  name: string;
  latitude: number;
  longitude: number;
}

export interface AssistantSettings {
  enabled: boolean;
  backend: string;
  consent_operator: string;
  consent_at: string | null;
  excluded_categories: number[];
  daily_review: boolean;
  /** Local hour at which the server reviews the day and may send a nudge; null = never. */
  review_hour: number | null;
  home: Place | null;
  /** Whether the server uses a weather service, i.e. `home` has an effect. */
  weather: boolean;
  /** Whether requests are possible now. */
  active: boolean;
  /** Empty: the server offers no assistant, so nothing about it is shown. */
  backends: AssistantBackend[];
}

export interface Run {
  id: number;
  kind: 'chat' | 'review';
  status: RunStatus;
  error: RunError;
  created_at: string;
  finished_at: string | null;
}

export interface Proposal {
  id: number;
  action: ProposalAction;
  /** Body of the API request that carries it out. */
  payload: Partial<Task & CalendarEvent & Note>;
  reason: string;
  /** The task to change, and its version when the assistant saw it. */
  target_id: number | null;
  target_version: number | null;
  client_id: string;
  status: ProposalStatus;
}

export interface ReviewItem {
  text: string;
  when: 'today' | 'week' | 'later';
  /** The item it is about, if any. */
  type: 'task' | 'event' | 'note' | null;
  id: number | null;
}

export interface Review extends Run {
  result: { summary: string; items: ReviewItem[] } | null;
  proposals: Proposal[];
}

export interface Fact {
  id: number;
  text: string;
  as_of: string;
}

export interface AssistantMessage {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  created_at: string;
  run: Run;
  proposals: Proposal[];
  facts: Fact[];
}

const URL = '/api/assistant/';
/** How long to wait between looks at a run; an open model can take minutes. */
export const POLL_MS = 1500;
const POLL_MAX_MS = 5000;

/** Today as YYYY-MM-DD. */
function localDay(): string {
  return new Date().toLocaleDateString('sv');
}

function isActive(run: Run): boolean {
  return run.status === 'queued' || run.status === 'running';
}

/**
 * The AI assistant. Online only: the server prepares the data and asks the AI service, and
 * nothing here is stored on the device.
 */
@Injectable({ providedIn: 'root' })
export class AssistantService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly tasks = inject(TasksStore);
  private readonly events = inject(EventsStore);
  private readonly notes = inject(NotesStore);
  private readonly categories = inject(CategoriesStore);

  private readonly _settings = signal<AssistantSettings | null>(null);
  private readonly _messages = signal<AssistantMessage[]>([]);
  private readonly _review = signal<Review | null>(null);
  private readonly lastReview = signal<Review | null>(null);
  /** The runs being waited for, by id. */
  private readonly polling = new Map<number, ReturnType<typeof setTimeout>>();
  /** The day (local) `dailyReview` last looked for a review. */
  private reviewDay = '';

  readonly settings = this._settings.asReadonly();
  readonly messages = this._messages.asReadonly();
  readonly available = computed(() => !!this._settings()?.backends.length);
  /** The last run, while its answer is awaited. */
  readonly thinking = computed(() => {
    const run = this._messages().at(-1)?.run;
    return !!run && isActive(run);
  });
  /** The latest finished review of the day. */
  readonly review = this._review.asReadonly();
  readonly reviewing = computed(() => {
    const run = this.lastReview();
    return !!run && isActive(run);
  });
  readonly reviewError = computed(() => this.lastReview()?.error || null);

  constructor() {
    this.auth.signedOut.subscribe(() => {
      for (const id of this.polling.keys()) this.stopPolling(id);
      this._settings.set(null);
      this._messages.set([]);
      this._review.set(null);
      this.lastReview.set(null);
      this.reviewDay = '';
    });
  }

  async loadSettings(): Promise<void> {
    this._settings.set(await firstValueFrom(this.http.get<AssistantSettings>(`${URL}settings/`)));
  }

  async updateSettings(changes: Partial<AssistantSettings>): Promise<void> {
    this._settings.set(
      await firstValueFrom(this.http.patch<AssistantSettings>(`${URL}settings/`, changes)),
    );
  }

  async loadMessages(): Promise<void> {
    this._messages.set(await this.fetch<AssistantMessage[]>('messages/'));
    if (this.thinking()) this.follow(this._messages().at(-1)!.run.id, () => this.loadMessages());
  }

  async send(text: string): Promise<void> {
    await firstValueFrom(this.http.post(`${URL}runs/`, { kind: 'chat', text }));
    await this.loadMessages();
  }

  async clear(): Promise<void> {
    await firstValueFrom(this.http.delete(`${URL}messages/`));
    const run = this._messages().at(-1)?.run;
    if (run) this.stopPolling(run.id);
    this._messages.set([]);
  }

  // Review

  /** Shows today's review; once a day it starts one, unless the user turned that off. */
  async dailyReview(): Promise<void> {
    const today = localDay();
    if (this.reviewDay === today) return;
    this.reviewDay = today;
    try {
      const { review } = await this.fetch<{ review: Review | null }>('review/');
      this._review.set(null); // yesterday's
      if (review) this.showReview(review);
      else if (this._settings()?.daily_review) await this.startReview();
    } catch (error) {
      this.reviewDay = '';
      throw error;
    }
  }

  async startReview(): Promise<void> {
    const body = { kind: 'review' };
    this.showReview(await firstValueFrom(this.http.post<Review>(`${URL}runs/`, body)));
  }

  private showReview(review: Review) {
    this.lastReview.set(review);
    if (review.status === 'done') this._review.set(review);
    if (isActive(review)) this.follow(review.id, (run) => this.showReview(run as Review));
  }

  /** The proposal a form was opened with (`?proposal=<id>`), if any. */
  async proposal(param: string | undefined): Promise<Proposal | undefined> {
    if (!param) return undefined;
    const id = Number(param);
    const find = () =>
      [...this._messages(), this._review()]
        .flatMap((source) => source?.proposals ?? [])
        .find((proposal) => proposal.id === id);
    if (!find()) {
      const [, { review }] = await Promise.all([
        this.loadMessages(),
        this.fetch<{ review: Review | null }>('review/'),
      ]);
      if (review) this.showReview(review);
    }
    return find();
  }

  async setStatus(id: number, status: ProposalStatus): Promise<void> {
    await firstValueFrom(this.http.patch(`${URL}proposals/${id}/`, { status }));
    const change = <T extends { proposals: Proposal[] }>(source: T): T => ({
      ...source,
      proposals: source.proposals.map((proposal) =>
        proposal.id === id ? { ...proposal, status } : proposal,
      ),
    });
    this.patchMessages(change);
    this._review.update((review) => review && change(review));
  }

  /** The task a proposal changes; `changed` when it was edited since the assistant saw it. */
  async target(proposal: Proposal): Promise<{ task: Task; changed: boolean }> {
    const task = await this.tasks.get(proposal.target_id!);
    return { task, changed: task.version !== proposal.target_version };
  }

  /** Carries a proposal out through the stores, like the forms do. */
  async accept(proposal: Proposal): Promise<void> {
    await this.apply(proposal);
    await this.setStatus(proposal.id, 'accepted');
  }

  /** Marks the proposal a form was opened with; the item itself is already saved. */
  async accepted(proposal: Proposal | undefined): Promise<void> {
    if (proposal) await this.setStatus(proposal.id, 'accepted').catch(() => undefined);
  }

  private async apply({ action, payload, target_id, client_id }: Proposal): Promise<void> {
    const user = this.auth.user();
    // Already created when only the status couldn't be saved the last time.
    const exists = (items: Entity[]) => items.some((item) => item.client_id === client_id);
    switch (action) {
      case 'create_task':
        if (exists(this.tasks.items())) return;
        await this.tasks.create(
          { ...(payload as Task), reminders: user?.default_task_reminders ?? [] },
          client_id,
        );
        return;
      case 'create_event':
        if (exists(this.events.items())) return;
        await this.events.create(
          { ...(payload as CalendarEvent), reminders: user?.default_reminders ?? [] },
          client_id,
        );
        return;
      case 'create_note':
        if (exists(this.notes.items())) return;
        await this.notes.create(payload as Note, client_id);
        return;
      case 'update_task':
        await this.tasks.get(target_id!);
        await this.tasks.update(target_id!, payload);
        return;
      case 'complete_task': {
        const task = await this.tasks.get(target_id!);
        if (task.status === 'active') {
          await this.tasks.update(target_id!, statusChange('finished'));
        }
      }
    }
  }

  categoryName(id: number | undefined): string {
    return (id && this.categories.byId().get(id)?.name) || '';
  }

  /** Towns with this name. */
  findPlaces(q: string): Promise<Place[]> {
    return firstValueFrom(this.http.get<Place[]>(`${URL}places/`, { params: { q } }));
  }

  // Facts

  async facts(): Promise<Fact[]> {
    return (await this.fetch<Page<Fact>>('facts/', { page_size: 100 })).results;
  }

  async updateFact(id: number, text: string): Promise<Fact> {
    const body = { text, as_of: localDay() };
    return firstValueFrom(this.http.patch<Fact>(`${URL}facts/${id}/`, body));
  }

  /** Forgets a fact; `restore` brings back the older one it replaced (undo). */
  async removeFact(id: number, restore = false): Promise<void> {
    const params = restore ? new HttpParams().set('restore', 1) : undefined;
    await firstValueFrom(this.http.delete(`${URL}facts/${id}/`, { params }));
    this.patchMessages((message) => ({
      ...message,
      facts: message.facts.filter((fact) => fact.id !== id),
    }));
  }

  /** The service worker answers from its cache when the server is slow: never for these. */
  private fetch<T>(path: string, query: Record<string, number> = {}): Promise<T> {
    const params = new HttpParams({ fromObject: query }).set('ngsw-bypass', '');
    return firstValueFrom(this.http.get<T>(URL + path, { params }));
  }

  private patchMessages(change: (message: AssistantMessage) => AssistantMessage) {
    this._messages.update((messages) => messages.map(change));
  }

  /** Asks for a run until it is finished, then calls `finished`. */
  private follow(id: number, finished: (run: Run) => unknown, delay = POLL_MS) {
    this.stopPolling(id);
    this.polling.set(
      id,
      setTimeout(async () => {
        const again = () => this.follow(id, finished, Math.min(delay * 1.3, POLL_MAX_MS));
        const timer = this.polling.get(id);
        try {
          const run = await this.fetch<Run>(`runs/${id}/`);
          // Cleared or signed out meanwhile.
          if (this.polling.get(id) !== timer) return;
          if (isActive(run)) return again();
          await finished(run);
          this.polling.delete(id);
        } catch (error) {
          const status = error instanceof HttpErrorResponse ? error.status : 0;
          // The server or the network may come back; a missing run or session won't.
          if (this.polling.get(id) === timer && (status === 0 || status >= 500)) again();
        }
      }, delay),
    );
  }

  private stopPolling(id: number) {
    clearTimeout(this.polling.get(id));
    this.polling.delete(id);
  }
}
