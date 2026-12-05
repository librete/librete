import { TestBed } from '@angular/core/testing';
import { Platform } from '@ionic/angular/platform';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BRAND_COLOR, NATIVE_PLUGINS, NativePlugins, NativeService } from './native.service';

describe('NativeService', () => {
  let plugins: { [K in keyof NativePlugins]: ReturnType<typeof vi.fn> };
  let native: boolean;
  let backHandler: (() => void) | undefined;

  beforeEach(() => {
    native = true;
    backHandler = undefined;
    plugins = {
      isNative: vi.fn(() => native),
      platform: vi.fn(() => 'android'),
      setStatusBarLight: vi.fn(async () => undefined),
      setStatusBarColor: vi.fn(async () => undefined),
      hideSplash: vi.fn(async () => undefined),
      minimizeApp: vi.fn(async () => undefined),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: NATIVE_PLUGINS, useValue: plugins },
        {
          provide: Platform,
          useValue: {
            backButton: {
              subscribeWithPriority: (_priority: number, handler: () => void) => {
                backHandler = handler;
              },
            },
          },
        },
      ],
    });
  });

  it('styles the status bar and hides the splash screen on Android', async () => {
    await TestBed.inject(NativeService).init();
    expect(plugins.setStatusBarLight).toHaveBeenCalled();
    expect(plugins.setStatusBarColor).toHaveBeenCalledWith(BRAND_COLOR);
    expect(plugins.hideSplash).toHaveBeenCalled();
  });

  it('still hides the splash screen if the status bar fails', async () => {
    plugins.setStatusBarLight.mockRejectedValueOnce(new Error('unavailable'));
    await TestBed.inject(NativeService).init();
    expect(plugins.hideSplash).toHaveBeenCalled();
  });

  it('minimises the app on back at the root page only', () => {
    let canGoBack = true;
    TestBed.inject(NativeService).handleBackButton(() => canGoBack);
    backHandler!();
    expect(plugins.minimizeApp).not.toHaveBeenCalled();
    canGoBack = false;
    backHandler!();
    expect(plugins.minimizeApp).toHaveBeenCalledOnce();
  });

  it('does nothing in the browser', async () => {
    native = false;
    const service = TestBed.inject(NativeService);
    await service.init();
    service.handleBackButton(() => false);
    expect(plugins.setStatusBarLight).not.toHaveBeenCalled();
    expect(plugins.hideSplash).not.toHaveBeenCalled();
    expect(backHandler).toBeUndefined();
  });
});
