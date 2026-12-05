import { Category } from '../core/models';

/** A colour a category can have; `name` is the translation key suffix (`categories.colors.*`). */
export interface PaletteColor {
  name: string;
  value: string;
}

/**
 * Category colours. Mid-tone hues that stay distinguishable in light and dark mode; text on
 * them is black or white, whichever contrasts more (see `contrastColor`).
 */
export const CATEGORY_COLORS: readonly PaletteColor[] = [
  { name: 'red', value: '#d32f2f' },
  { name: 'orange', value: '#ef6c00' },
  { name: 'amber', value: '#f9a825' },
  { name: 'green', value: '#388e3c' },
  { name: 'teal', value: '#00897b' },
  { name: 'cyan', value: '#0097a7' },
  { name: 'blue', value: '#1976d2' },
  { name: 'indigo', value: '#3949ab' },
  { name: 'purple', value: '#7b1fa2' },
  { name: 'pink', value: '#c2185b' },
  { name: 'brown', value: '#6d4c41' },
  { name: 'grey', value: '#607d8b' },
];

const HEX = /^#[0-9a-f]{6}$/i;

/** Whether `value` is a colour as the API stores it (`#rrggbb`). */
export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX.test(value);
}

/** `#RRGGBB` in any case → `#rrggbb` (as the API stores it); anything else → null. */
export function normalizeColor(value: unknown): string | null {
  return isHexColor(value) ? value.toLowerCase() : null;
}

/** WCAG relative luminance of a `#rrggbb` colour. */
export function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two `#rrggbb` colours (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** Black or white, whichever is more readable on `background`. */
export function contrastColor(background: string): '#000000' | '#ffffff' {
  return contrastRatio(background, '#000000') >= contrastRatio(background, '#ffffff')
    ? '#000000'
    : '#ffffff';
}

/** The palette entry of a colour (null for custom colours or none). */
export function paletteColor(value: string | null | undefined): PaletteColor | null {
  const color = normalizeColor(value);
  return CATEGORY_COLORS.find((entry) => entry.value === color) ?? null;
}

/** A category's colour, if it has a valid one. */
export function categoryColor(category: Pick<Category, 'color'> | null | undefined): string | null {
  return normalizeColor(category?.color);
}
