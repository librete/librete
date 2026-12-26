import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { UiService } from '../../core/ui.service';
import { API, flushPromises, setup } from '../../testing';
import { CalendarFeed } from './calendar-feed';

const URL = `${API}/api/users/me/ics/`;
const FEED = { url: 'https://example.com/ics/secret.ics', include_tasks: false };

describe('CalendarFeed', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<CalendarFeed>;
  const ui = { confirm: vi.fn(), toast: vi.fn(), error: vi.fn() };
  const element = () => fixture.nativeElement as HTMLElement;

  async function answer(method: string, body: object | null, status = 200) {
    const request = http.expectOne((sent) => sent.method === method && sent.url === URL);
    request.flush(body, { status, statusText: 'x' });
    await flushPromises();
    fixture.detectChanges();
    return request.request;
  }

  function click(key: string) {
    const button = [...element().querySelectorAll<HTMLElement>('ion-button')].find((item) =>
      item.textContent?.includes(key),
    );
    button!.click();
  }

  beforeEach(() => {
    vi.resetAllMocks();
    ({ http } = setup([{ provide: UiService, useValue: ui }]));
    fixture = TestBed.createComponent(CalendarFeed);
    fixture.detectChanges();
  });

  it('creates the address and shows it, also as a link for calendar apps', async () => {
    await answer('GET', { url: null, include_tasks: false });
    expect(element().querySelector('.feed-url')).toBeNull();
    click('settings.feed.create');
    await answer('POST', FEED);
    const input = element().querySelector('.feed-url') as HTMLIonInputElement;
    expect(input.value).toBe(FEED.url);
    const links = [...element().querySelectorAll('ion-button')].map((button) => button.href);
    expect(links).toContain('webcal://example.com/ics/secret.ics');
  });

  it('replaces the address or turns it off only after confirmation', async () => {
    await answer('GET', FEED);
    ui.confirm.mockResolvedValue(false);
    click('settings.feed.replace.button');
    click('settings.feed.off.button');
    await flushPromises();
    http.expectNone((sent) => sent.url === URL);

    ui.confirm.mockResolvedValue(true);
    click('settings.feed.off.button');
    await flushPromises();
    await answer('DELETE', null, 204);
    expect(element().querySelector('.feed-url')).toBeNull();
    expect(element().textContent).toContain('settings.feed.create');
  });

  it('includes tasks, and goes back when saving fails', async () => {
    await answer('GET', FEED);
    const toggle = () => element().querySelector('ion-toggle') as HTMLIonToggleElement;
    const change = (checked: boolean) => {
      toggle().checked = checked; // as a tap does
      toggle().dispatchEvent(new CustomEvent('ionChange', { detail: { checked } }));
      fixture.detectChanges();
    };
    change(true);
    const request = await answer('PATCH', { ...FEED, include_tasks: true });
    expect(request.body).toEqual({ include_tasks: true });
    expect(toggle().checked).toBe(true);

    change(false);
    await answer('PATCH', {}, 500);
    expect(ui.error).toHaveBeenCalled();
    expect(toggle().checked).toBe(true);
  });

  it('can retry when the server was unreachable', async () => {
    await answer('GET', {}, 503);
    expect(element().textContent).toContain('settings.feed.unavailable');
    click('settings.feed.retry');
    await answer('GET', FEED);
    expect(element().querySelector('.feed-url')).not.toBeNull();
  });
});
