import { InjectionToken } from '@angular/core';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

export type PermissionState = 'granted' | 'denied' | 'prompt';

/** A reminder notification scheduled on the device. */
export interface DeviceReminder {
  id: number;
  /** Time to show it, in ms since the epoch. */
  at: number;
  title: string;
  body: string;
  eventId: number;
}

/** The device APIs the reminder scheduler uses (replaceable in tests). */
export interface LocalNotificationsApi {
  /** True in the Android app; the browser uses server push instead. */
  isAvailable(): boolean;
  permission(): Promise<PermissionState>;
  requestPermission(): Promise<PermissionState>;
  /** Android 12+: whether reminders can fire at the exact minute. */
  exactAlarms(): Promise<PermissionState>;
  openExactAlarmSettings(): Promise<void>;
  createChannel(name: string, description: string): Promise<void>;
  pending(): Promise<DeviceReminder[]>;
  schedule(reminders: DeviceReminder[]): Promise<void>;
  cancel(ids: number[]): Promise<void>;
  /** The user tapped a reminder. */
  onOpen(handler: (eventId: number) => void): void;
  /** The app came back to the foreground. */
  onResume(handler: () => void): void;
}

export const CHANNEL_ID = 'event-reminders';

function toState(value: string): PermissionState {
  return value === 'granted' ? 'granted' : value === 'denied' ? 'denied' : 'prompt';
}

export const LOCAL_NOTIFICATIONS = new InjectionToken<LocalNotificationsApi>(
  'LOCAL_NOTIFICATIONS',
  {
    providedIn: 'root',
    factory: (): LocalNotificationsApi => ({
      isAvailable: () => Capacitor.isNativePlatform(),
      permission: async () => toState((await LocalNotifications.checkPermissions()).display),
      requestPermission: async () =>
        toState((await LocalNotifications.requestPermissions()).display),
      exactAlarms: async () =>
        Capacitor.getPlatform() === 'android'
          ? toState((await LocalNotifications.checkExactNotificationSetting()).exact_alarm)
          : 'granted',
      openExactAlarmSettings: async () => {
        await LocalNotifications.changeExactNotificationSetting();
      },
      createChannel: async (name, description) => {
        if (Capacitor.getPlatform() !== 'android') return;
        await LocalNotifications.createChannel({
          id: CHANNEL_ID,
          name,
          description,
          importance: 4,
          visibility: 1,
        });
      },
      pending: async () =>
        (await LocalNotifications.getPending()).notifications.map((notification) => ({
          id: notification.id,
          at: Number(notification.extra?.at ?? 0),
          title: notification.title,
          body: notification.body,
          eventId: Number(notification.extra?.eventId ?? 0),
        })),
      schedule: async (reminders) => {
        if (!reminders.length) return;
        await LocalNotifications.schedule({
          notifications: reminders.map((reminder) => ({
            id: reminder.id,
            title: reminder.title,
            body: reminder.body,
            channelId: CHANNEL_ID,
            smallIcon: 'ic_stat_librete',
            iconColor: '#2f5977',
            schedule: { at: new Date(reminder.at), allowWhileIdle: true },
            extra: { eventId: reminder.eventId, at: reminder.at },
          })),
        });
      },
      cancel: async (ids) => {
        if (!ids.length) return;
        await LocalNotifications.cancel({ notifications: ids.map((id) => ({ id })) });
      },
      onOpen: (handler) => {
        void LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
          const eventId = Number(action.notification.extra?.eventId);
          if (eventId) handler(eventId);
        });
      },
      onResume: (handler) => {
        void App.addListener('resume', handler);
      },
    }),
  },
);
