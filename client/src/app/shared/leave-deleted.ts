import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { IonRouterOutlet } from '@ionic/angular/ion-router-outlet';

/**
 * For detail pages: goes back to the page the deleted item was opened from (its category, the
 * search, …) like the back button does, or to `list` when it was opened directly.
 * `isGone(url)` tells whether that page showed something deleted along with the item.
 */
export function injectLeaveDeleted(list: string, isGone: (url: string) => boolean = () => false) {
  const router = inject(Router);
  const outlet = inject(IonRouterOutlet, { optional: true });
  return async () => {
    if (outlet?.canGoBack()) {
      await outlet.pop();
      if (!isGone(router.url)) return;
    }
    await router.navigateByUrl(list, { replaceUrl: true });
  };
}
