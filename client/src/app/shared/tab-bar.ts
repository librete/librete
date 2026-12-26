import { Component, ElementRef, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonRouterLinkWithHref } from '@ionic/angular/ion-router-link';
import { TranslatePipe } from '@ngx-translate/core';

/**
 * The main sections at the bottom of the main pages on narrow screens (wide ones always show the
 * side menu). Part of each page rather than of the shell, so that forms and detail pages get the
 * whole screen and the add button stays above it. Hidden while the on-screen keyboard is open.
 */
@Component({
  selector: 'app-tab-bar',
  imports: [IonIcon, IonRouterLinkWithHref, RouterLink, RouterLinkActive, TranslatePipe],
  host: {
    '[class.keyboard]': 'keyboard()',
    '(window:keyboardWillShow)': 'keyboard.set(true)',
    '(window:keyboardWillHide)': 'keyboard.set(false)',
  },
  template: `
    <nav [attr.aria-label]="'menu.sections' | translate">
      @for (tab of tabs; track tab.url) {
        <a
          [routerLink]="tab.url"
          routerDirection="root"
          #link="routerLinkActive"
          (click)="tap(link.isActive, $event)"
          routerLinkActive="active"
          ariaCurrentWhenActive="page"
        >
          <span class="icon"><ion-icon [name]="tab.icon" aria-hidden="true" /></span>
          {{ tab.title | translate }}
        </a>
      }
    </nav>
  `,
  styles: `
    :host {
      display: block;
      flex: none;
      z-index: 10;
      border-top: 1px solid var(--app-line);
      background: var(--ion-background-color);
      padding-bottom: var(--ion-safe-area-bottom, 0px);
    }
    :host(.keyboard) {
      display: none;
    }
    nav {
      display: flex;
      max-width: 560px;
      margin: 0 auto;
    }
    a {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 2px;
      padding: 6px 0 8px;
      font-size: 0.75rem;
      font-weight: 500;
      color: var(--ion-color-medium);
      text-decoration: none;
      -webkit-tap-highlight-color: transparent;
    }
    .icon {
      display: grid;
      place-items: center;
      width: 52px;
      height: 28px;
      border-radius: 14px;
      font-size: 1.35rem;
    }
    a.active {
      color: var(--ion-color-primary);
    }
    a.active .icon {
      background: rgba(var(--ion-color-primary-rgb), 0.14);
    }
    a:focus-visible {
      outline: 2px solid var(--ion-color-primary);
      outline-offset: -2px;
    }
    /* From here on the split pane shows the side menu (when="lg"). */
    @media (min-width: 992px) {
      :host {
        display: none;
      }
    }
  `,
})
export class TabBar {
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly keyboard = signal(false);
  protected readonly tabs = [
    { title: 'menu.home', url: '/home', icon: 'home-outline' },
    { title: 'menu.calendar', url: '/calendar', icon: 'calendar-number-outline' },
    { title: 'menu.events', url: '/events', icon: 'calendar-outline' },
    { title: 'menu.tasks', url: '/tasks', icon: 'checkbox-outline' },
    { title: 'menu.notes', url: '/notes', icon: 'document-text-outline' },
  ];

  /** Tapping the section already shown scrolls it back to the top. */
  protected tap(active: boolean, event: Event) {
    if (!active) return;
    event.preventDefault();
    const content = this.element.nativeElement.parentElement?.querySelector('ion-content');
    void content?.scrollToTop(300);
  }
}
