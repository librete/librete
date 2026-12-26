import { WritableSignal, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Platform } from '@ionic/angular/platform';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { NATIVE_PLUGINS, NativePlugins, NativeService } from './native.service';
import { BAR_COLORS, ThemeService } from './theme.service';

describe('NativeService', () => {
  let plugins: { [K in keyof NativePlugins]: ReturnType<typeof vi.fn> };
  let native: boolean;
  let dark: WritableSignal<boolean>;
  let backHandler: (() => void) | undefined;

  beforeEach(() => {
    native = true;
    dark = signal(false);
    backHandler = undefined;
    plugins = {
      isNative: vi.fn(() => native),
      platform: vi.fn(() => 'android'),
      setStatusBarStyle: vi.fn(async () => undefined),
      setStatusBarColor: vi.fn(async () => undefined),
      hideSplash: vi.fn(async () => undefined),
      minimizeApp: vi.fn(async () => undefined),
      onLink: vi.fn(),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: NATIVE_PLUGINS, useValue: plugins },
        { provide: ThemeService, useValue: { dark } },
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
    TestBed.tick();
    await vi.waitFor(() => expect(plugins.setStatusBarColor).toHaveBeenCalled());
    expect(plugins.setStatusBarStyle).toHaveBeenCalledWith(false);
    expect(plugins.setStatusBarColor).toHaveBeenCalledWith(BAR_COLORS.light);
    expect(plugins.hideSplash).toHaveBeenCalled();
  });

  it('restyles the status bar when the app turns dark', async () => {
    await TestBed.inject(NativeService).init();
    dark.set(true);
    TestBed.tick();
    await vi.waitFor(() =>
      expect(plugins.setStatusBarColor).toHaveBeenLastCalledWith(BAR_COLORS.dark),
    );
    expect(plugins.setStatusBarStyle).toHaveBeenLastCalledWith(true);
  });

  it('still hides the splash screen if the status bar fails', async () => {
    plugins.setStatusBarStyle.mockRejectedValueOnce(new Error('unavailable'));
    await TestBed.inject(NativeService).init();
    TestBed.tick();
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

  it('opens the share page for text shared from another app', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await TestBed.inject(NativeService).init();
    const open = plugins.onLink.mock.calls[0][0];
    open('librete://share?title=Banitsa&text=https%3A%2F%2Fexample.com%2F%3Fa%3D1%26b%3D2');
    expect(navigate).toHaveBeenCalledWith(['/share'], {
      queryParams: { title: 'Banitsa', text: 'https://example.com/?a=1&b=2' },
    });
    navigate.mockClear();
    open('https://example.com/share?text=x');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('does nothing in the browser', async () => {
    native = false;
    const service = TestBed.inject(NativeService);
    await service.init();
    service.handleBackButton(() => false);
    expect(plugins.setStatusBarStyle).not.toHaveBeenCalled();
    expect(plugins.hideSplash).not.toHaveBeenCalled();
    expect(backHandler).toBeUndefined();
  });
});
