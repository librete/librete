import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonBadge } from '@ionic/angular/ion-badge';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonFab } from '@ionic/angular/ion-fab';
import { IonFabButton } from '@ionic/angular/ion-fab-button';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonItemOption } from '@ionic/angular/ion-item-option';
import { IonItemOptions } from '@ionic/angular/ion-item-options';
import { IonItemSliding } from '@ionic/angular/ion-item-sliding';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonList } from '@ionic/angular/ion-list';
import { IonMenuButton } from '@ionic/angular/ion-menu-button';
import { IonRefresher } from '@ionic/angular/ion-refresher';
import { IonRefresherContent } from '@ionic/angular/ion-refresher-content';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { IonSearchbar } from '@ionic/angular/ion-searchbar';
import { IonSkeletonText } from '@ionic/angular/ion-skeleton-text';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { Category } from '../../core/models';
import { CategoriesStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { EmptyState } from '../../shared/empty-state';
import { matchesSearch } from '../search';
import { confirmCategoryDelete } from './confirm-delete';

@Component({
  selector: 'app-category-list',
  imports: [
    IonBadge,
    IonButtons,
    IonContent,
    IonFab,
    IonFabButton,
    IonHeader,
    IonIcon,
    IonItem,
    IonItemOption,
    IonItemOptions,
    IonItemSliding,
    IonLabel,
    IonList,
    IonMenuButton,
    IonRefresher,
    IonRefresherContent,
    IonRouterLink,
    IonSearchbar,
    IonSkeletonText,
    IonTitle,
    IonToolbar,
    EmptyState,
    RouterLink,
    TranslatePipe,
  ],
  templateUrl: './category-list.page.html',
  styleUrl: '../list-page.scss',
})
export default class CategoryListPage {
  protected readonly store = inject(CategoriesStore);
  private readonly ui = inject(UiService);

  protected readonly search = signal('');
  protected readonly categories = computed(() =>
    this.store
      .items()
      .filter((category) => matchesSearch(this.search(), category.name, category.description))
      .sort((a, b) => a.name.localeCompare(b.name)),
  );

  constructor() {
    void this.load();
  }

  async load(force = false) {
    try {
      await this.store.load(force);
    } catch (error) {
      await this.ui.error(error);
    }
  }

  async refresh(event: CustomEvent) {
    await this.load(true);
    await (event.target as HTMLIonRefresherElement).complete();
  }

  async remove(category: Category, sliding: IonItemSliding) {
    await sliding.close();
    if (!(await confirmCategoryDelete(this.ui, category))) return;
    try {
      await this.store.remove(category.id);
      await this.ui.toast('categories.delete.done');
    } catch (error) {
      await this.ui.error(error);
    }
  }
}
