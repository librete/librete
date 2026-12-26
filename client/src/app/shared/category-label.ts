import { Component, computed, inject, input } from '@angular/core';

import { CategoriesStore } from '../core/stores';
import { categoryColor } from './colors';

/** A category's name with its colour, in the details line of a list row. */
@Component({
  selector: 'app-category-label',
  template: `
    @if (category(); as category) {
      <span class="category-dot" [style.--category-color]="color()" aria-hidden="true"></span
      >{{ category.name }}
    }
  `,
})
export class CategoryLabel {
  private readonly categories = inject(CategoriesStore);

  readonly id = input.required<number>();
  protected readonly category = computed(() => this.categories.byId().get(this.id()));
  protected readonly color = computed(() => categoryColor(this.category()));
}
