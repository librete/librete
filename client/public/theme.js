/*
 * Applies the theme before the first paint, so a dark page doesn't flash white. Runs before
 * the app loads; ThemeService (src/app/core/theme.service.ts) takes over from there and must
 * use the same storage key, class and colours.
 */
(function () {
  var choice = null;
  try {
    choice = localStorage.getItem('librete.theme');
  } catch (error) {
    // Storage is blocked: follow the system.
  }
  var dark =
    choice === 'dark' || (choice !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  if (dark) {
    document.documentElement.classList.add('ion-palette-dark');
    document.querySelector('meta[name="theme-color"]').content = '#11181d';
  }
})();
