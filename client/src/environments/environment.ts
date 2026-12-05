/** Development configuration (`ng serve`). */
export const environment = {
  production: false,
  /** API origin for the browser build. */
  apiUrl: 'http://localhost:8000',
  /** API origin for the native (Capacitor) app. 10.0.2.2 is the host machine from the
   * Android emulator. */
  nativeApiUrl: 'http://10.0.2.2:8000',
};
