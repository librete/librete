import { Component, computed, inject, signal } from '@angular/core';
import { IonBadge } from '@ionic/angular/ion-badge';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonLabel } from '@ionic/angular/ion-label';

import { TranslatePipe } from '@ngx-translate/core';

import { Category } from '../../core/models';
import { CategoriesStore, isOwn } from '../../core/stores';
import { SyncMarkers } from '../../core/sync-markers.service';
import { UiService } from '../../core/ui.service';
import { categoryColor } from '../../shared/colors';
import { EntityList } from '../../shared/entity-list';
import { InvitationsCard } from '../sharing/invitations-card';
import { SwipeItem } from '../../shared/swipe-item';
import { matchesSearch } from '../search';
import { confirmCategoryDelete } from './confirm-delete';

@Component({
  selector: 'app-category-list',
  imports: [IonBadge, IonIcon, IonLabel, EntityList, InvitationsCard, SwipeItem, TranslatePipe],
  templateUrl: './category-list.page.html',
  styleUrl: '../list-page.scss',
})
export default class CategoryListPage {
  protected readonly store = inject(CategoriesStore);
  private readonly ui = inject(UiService);
  protected readonly markers = inject(SyncMarkers);

  protected readonly search = signal('');
  protected readonly categories = computed(() =>
    this.store
      .items()
      .filter((category) => matchesSearch(this.search(), category.name, category.description))
      .sort((a, b) => a.name.localeCompare(b.name)),
  );

  protected readonly refresh = () => this.load(true);
  protected readonly colorOf = categoryColor;
  protected readonly isOwn = isOwn;

  constructor() {
    void this.load();
  }

  async load(force = false) {
    try {
      await this.store.load(force);
    } catch (error) {
      await this.ui.loadError(error);
    }
  }

  async remove(category: Category) {
    if (!(await confirmCategoryDelete(this.ui, category))) return;
    try {
      await this.store.remove(category.id);
      await this.ui.toast('categories.delete.done');
    } catch (error) {
      await this.ui.error(error);
    }
  }
}
