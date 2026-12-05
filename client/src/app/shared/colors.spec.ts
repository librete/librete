import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { provideTranslateService } from '@ngx-translate/core';
import { describe, expect, it } from 'vitest';

import { ColorPicker } from './color-picker';
import {
  CATEGORY_COLORS,
  categoryColor,
  contrastColor,
  contrastRatio,
  isHexColor,
  normalizeColor,
  paletteColor,
} from './colors';

describe('colours', () => {
  it('accepts only #rrggbb and stores it lower-case', () => {
    expect(isHexColor('#1976D2')).toBe(true);
    expect(normalizeColor('#1976D2')).toBe('#1976d2');
    for (const bad of ['1976d2', '#fff', '#1976d2ff', 'blue', '', null, undefined, 42]) {
      expect(normalizeColor(bad)).toBeNull();
    }
  });

  it('gives categories without a (valid) colour none', () => {
    expect(categoryColor({ color: '#D32F2F' })).toBe('#d32f2f');
    expect(categoryColor({ color: null })).toBeNull();
    expect(categoryColor({})).toBeNull();
    expect(categoryColor({ color: 'red' })).toBeNull();
    expect(categoryColor(undefined)).toBeNull();
  });

  it('picks readable text for a background', () => {
    expect(contrastColor('#000000')).toBe('#ffffff');
    expect(contrastColor('#ffffff')).toBe('#000000');
    expect(contrastColor('#f9a825')).toBe('#000000'); // amber
    expect(contrastColor('#3949ab')).toBe('#ffffff'); // indigo
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21);
  });

  it('has a palette of distinct colours with readable text', () => {
    expect(CATEGORY_COLORS.length).toBe(12);
    expect(new Set(CATEGORY_COLORS.map((c) => c.value)).size).toBe(12);
    for (const color of CATEGORY_COLORS) {
      expect(isHexColor(color.value) && color.value === color.value.toLowerCase()).toBe(true);
      // WCAG AA for large text and UI components.
      expect(contrastRatio(color.value, contrastColor(color.value))).toBeGreaterThanOrEqual(4);
    }
  });

  it('finds palette entries case-insensitively', () => {
    expect(paletteColor('#1976D2')?.name).toBe('blue');
    expect(paletteColor('#123456')).toBeNull();
    expect(paletteColor(null)).toBeNull();
  });
});

@Component({
  imports: [ColorPicker, ReactiveFormsModule],
  template: `<app-color-picker [formControl]="control" />`,
})
class Host {
  control = new FormControl<string | null>(null);
}

function render(initial: string | null = null) {
  TestBed.configureTestingModule({ providers: [provideTranslateService()] });
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.control.setValue(initial);
  fixture.autoDetectChanges();
  const element = fixture.nativeElement as HTMLElement;
  const radios = () => [...element.querySelectorAll<HTMLInputElement>('input[type=radio]')];
  const labelOf = (input: HTMLInputElement) => input.closest('label')!.textContent!.trim();
  return { fixture, control: fixture.componentInstance.control, radios, labelOf };
}

describe('ColorPicker', () => {
  it('offers "none" and the palette, with accessible names', async () => {
    const { fixture, radios, labelOf } = render();
    await fixture.whenStable();
    expect(radios().length).toBe(13);
    expect(labelOf(radios()[0])).toBe('categories.colors.none');
    expect(labelOf(radios()[1])).toBe('categories.colors.red');
    expect(radios()[0].checked).toBe(true);
  });

  it('writes the chosen colour and "none" as null', async () => {
    const { fixture, control, radios } = render();
    await fixture.whenStable();
    const blue = radios().find((r) => r.value === '#1976d2')!;
    blue.click();
    expect(control.value).toBe('#1976d2');
    radios()[0].click();
    expect(control.value).toBeNull();
  });

  it('shows the current colour (any case) as selected', async () => {
    const { fixture, radios } = render('#1976D2');
    await fixture.whenStable();
    expect(radios().find((r) => r.checked)?.value).toBe('#1976d2');
  });

  it('keeps a colour from outside the palette as "custom"', async () => {
    const { fixture, control, radios, labelOf } = render('#123456');
    await fixture.whenStable();
    expect(radios().length).toBe(14);
    const checked = radios().find((r) => r.checked)!;
    expect(labelOf(checked)).toBe('categories.colors.custom');
    expect(control.value).toBe('#123456');
  });
});
