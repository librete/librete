import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SyncService } from '../../core/sync.service';
import { UiService } from '../../core/ui.service';
import { API, flushPromises, setup } from '../../testing';
import ImportPage, { ImportResult } from './import.page';

const event = (name: string, status: 'new' | 'existing' | 'skipped') => ({
  name,
  start_date: status === 'skipped' ? null : '2030-05-02T09:00:00Z',
  end_date: status === 'skipped' ? null : '2030-05-02T10:00:00Z',
  location: '',
  recurrence: null,
  status,
});
const RESULT: ImportResult = {
  events: [event('Dentist', 'new'), event('Concert', 'existing'), event('Broken', 'skipped')],
  new: 1,
  existing: 1,
  skipped: 1,
};

describe('ImportPage', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<ImportPage>;
  const ui = { toast: vi.fn(), error: vi.fn(), loadError: vi.fn() };
  const sync = { sync: vi.fn(async () => undefined) };
  const text = () => (fixture.nativeElement as HTMLElement).textContent;
  const submit = () => fixture.nativeElement.querySelector('.save ion-button') as HTMLElement;

  async function update() {
    await flushPromises();
    fixture.detectChanges();
  }

  async function choose(file: File) {
    const input = fixture.nativeElement.querySelector('input[type=file]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    input.dispatchEvent(new Event('change'));
    await update();
  }

  const answer = async (body: object, status = 200) => {
    const request = http.expectOne(`${API}/api/events/import/`);
    request.flush(body, { status, statusText: 'x' });
    await update();
    return request.request.body;
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    ({ http } = setup([
      { provide: UiService, useValue: ui },
      { provide: SyncService, useValue: sync },
    ]));
    fixture = TestBed.createComponent(ImportPage);
    fixture.detectChanges();
    const category = { id: 3, name: 'Work', description: '', color: null };
    http
      .expectOne((request) => request.url === `${API}/api/categories/`)
      .flush({ count: 1, next: null, previous: null, results: [category] });
    await update();
  });

  it('shows what the file contains, then imports it and fetches the new events', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    await choose(new File(['BEGIN:VCALENDAR'], 'work.ics'));
    expect(await answer(RESULT)).toEqual({ ics: 'BEGIN:VCALENDAR', dry_run: true });
    for (const part of ['work.ics', 'Dentist', 'import.status.existing', 'import.status.skipped']) {
      expect(text()).toContain(part);
    }
    expect(sync.sync).not.toHaveBeenCalled();

    submit().click();
    expect(await answer(RESULT)).toEqual({ ics: 'BEGIN:VCALENDAR', category: 3 });
    expect(sync.sync).toHaveBeenCalledOnce();
    expect(ui.toast).toHaveBeenCalledWith('import.done', { count: 1 });
    expect(navigate).toHaveBeenCalledWith('/events', { replaceUrl: true });
  });

  it('offers no import when nothing is new', async () => {
    await choose(new File(['x'], 'old.ics'));
    await answer({ events: [event('Concert', 'existing')], new: 0, existing: 1, skipped: 0 });
    expect(text()).toContain('import.nothingNew');
    expect(submit()).toBeNull();
  });

  it('explains why a file can’t be read', async () => {
    await choose(new File(['hello'], 'letter.txt'));
    await answer({ ics: ['This is not a valid calendar (.ics) file.'] }, 400);
    expect(text()).toContain('This is not a valid calendar (.ics) file.');
    expect(submit()).toBeNull();
  });

  it('doesn’t send a file that is too large', async () => {
    await choose(new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'huge.ics'));
    http.expectNone(`${API}/api/events/import/`);
    expect(text()).toContain('import.tooLarge');
  });
});
