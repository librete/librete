import { Component, forwardRef, input, signal } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';

import { CATEGORY_COLORS, normalizeColor, paletteColor } from './colors';

let pickers = 0;

/**
 * Form control for a category colour: "none" plus the palette, as native radio buttons
 * (keyboard and screen-reader friendly). The value is `#rrggbb` or null. A colour outside the
 * palette (set elsewhere) is kept and shown as "custom".
 */
@Component({
  selector: 'app-color-picker',
  imports: [TranslatePipe],
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => ColorPicker), multi: true },
  ],
  template: `
    <fieldset [disabled]="disabled()">
      <legend>{{ label() | translate }}</legend>
      <div class="swatches">
        <label class="swatch none" [title]="'categories.colors.none' | translate">
          <input
            type="radio"
            [name]="name"
            [checked]="value() === null"
            (change)="select(null)"
            (blur)="onTouched()"
          />
          <span class="dot" aria-hidden="true"></span>
          <span class="visually-hidden">{{ 'categories.colors.none' | translate }}</span>
        </label>
        @if (custom(); as color) {
          <label class="swatch" [title]="'categories.colors.custom' | translate">
            <input
              type="radio"
              [name]="name"
              [checked]="true"
              (change)="select(color)"
              (blur)="onTouched()"
            />
            <span class="dot" [style.background]="color" aria-hidden="true"></span>
            <span class="visually-hidden">{{ 'categories.colors.custom' | translate }}</span>
          </label>
        }
        @for (color of colors; track color.value) {
          <label class="swatch" [title]="'categories.colors.' + color.name | translate">
            <input
              type="radio"
              [name]="name"
              [value]="color.value"
              [checked]="value() === color.value"
              (change)="select(color.value)"
              (blur)="onTouched()"
            />
            <span class="dot" [style.background]="color.value" aria-hidden="true"></span>
            <span class="visually-hidden">{{ 'categories.colors.' + color.name | translate }}</span>
          </label>
        }
      </div>
    </fieldset>
  `,
  styles: `
    fieldset {
      border: 0;
      margin: 16px 0 0;
      padding: 0 4px;
    }
    legend {
      font-size: 0.85rem;
      color: var(--ion-color-medium);
      margin-bottom: 8px;
    }
    .swatches {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }
    .swatch {
      position: relative;
      cursor: pointer;
    }
    input {
      position: absolute;
      opacity: 0;
      inset: 0;
      margin: 0;
      cursor: pointer;
    }
    .dot {
      display: block;
      width: 32px;
      height: 32px;
      border-radius: 50%;
      box-sizing: border-box;
      border: 1px solid rgba(var(--ion-text-color-rgb, 0, 0, 0), 0.25);
    }
    .none .dot {
      background: linear-gradient(
        135deg,
        transparent 46%,
        var(--ion-color-medium) 46%,
        var(--ion-color-medium) 54%,
        transparent 54%
      );
    }
    input:checked + .dot {
      outline: 3px solid var(--ion-color-primary);
      outline-offset: 2px;
    }
    input:focus-visible + .dot {
      outline: 3px dashed var(--ion-color-primary);
      outline-offset: 2px;
    }
    .visually-hidden {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  `,
})
export class ColorPicker implements ControlValueAccessor {
  readonly label = input('categories.fields.color');

  protected readonly colors = CATEGORY_COLORS;
  protected readonly name = `color-picker-${++pickers}`;
  protected readonly value = signal<string | null>(null);
  protected readonly disabled = signal(false);
  /** The current value when it is not one of the palette colours. */
  protected readonly custom = signal<string | null>(null);

  private onChange: (value: string | null) => void = () => undefined;
  protected onTouched: () => void = () => undefined;

  writeValue(value: unknown): void {
    const color = normalizeColor(value);
    this.value.set(color);
    this.custom.set(color && !paletteColor(color) ? color : null);
  }

  registerOnChange(fn: (value: string | null) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.disabled.set(disabled);
  }

  protected select(color: string | null): void {
    this.value.set(color);
    this.onChange(color);
  }
}
