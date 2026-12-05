import { Injectable } from '@angular/core';
import { SecureStorage } from '@aparajita/capacitor-secure-storage';

const KEY = 'session_token';

/** Persists the session token: Keychain/Keystore on devices, localStorage on the web. */
@Injectable({ providedIn: 'root' })
export class TokenStorage {
  async get(): Promise<string | null> {
    try {
      const value = await SecureStorage.get(KEY);
      return typeof value === 'string' ? value : null;
    } catch {
      return null;
    }
  }

  async set(token: string): Promise<void> {
    await SecureStorage.set(KEY, token);
  }

  async clear(): Promise<void> {
    try {
      await SecureStorage.remove(KEY);
    } catch {
      // Nothing stored.
    }
  }
}
