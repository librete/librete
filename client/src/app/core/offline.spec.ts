import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ToastController } from '@ionic/angular/toast-controller';
import { provideTranslateService } from '@ngx-translate/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NetworkService } from './network.service';
import { UiService } from './ui.service';

function setOnline(online: boolean) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });
  window.dispatchEvent(new Event(online ? 'online' : 'offline'));
}

describe('offline handling', () => {
  let messages: string[];

  beforeEach(() => {
    messages = [];
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService(),
        {
          provide: ToastController,
          useValue: {
            create: vi.fn(async ({ message }: { message: string }) => {
              messages.push(message);
              return { present: async () => undefined };
            }),
          },
        },
      ],
    });
  });

  afterEach(() => setOnline(true));

  const networkError = () => new HttpErrorResponse({ status: 0 });
  const serverError = () => new HttpErrorResponse({ status: 500 });

  it('tracks the online state', () => {
    const network = TestBed.inject(NetworkService);
    setOnline(false);
    expect(network.online()).toBe(false);
    setOnline(true);
    expect(network.online()).toBe(true);
  });

  it('keeps failed loads quiet while offline', async () => {
    const ui = TestBed.inject(UiService);
    TestBed.inject(NetworkService);
    setOnline(false);
    await ui.loadError(networkError());
    expect(messages).toEqual([]);
  });

  it('still reports failed loads when online', async () => {
    const ui = TestBed.inject(UiService);
    await ui.loadError(networkError());
    await ui.loadError(serverError());
    expect(messages).toEqual(['errors.network', 'errors.unexpected']);
  });

  it('says that changes were not saved when a save fails offline', async () => {
    const ui = TestBed.inject(UiService);
    TestBed.inject(NetworkService);
    setOnline(false);
    await ui.error(networkError(), ['errors.network']);
    expect(messages).toEqual(['errors.offlineSave']);
  });
});
