import { InjectionToken } from '@angular/core';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

export type PermissionState = 'granted' | 'denied' | 'prompt';

export type ReminderKind = 'event' | 'task';

/** A reminder notification scheduled on the device. */
export interface DeviceReminder {
  id: number;
  /** Time to show it, in ms since the epoch. */
  at: number;
  title: string;
  body: string;
  kind: ReminderKind;
  /** The event's or task's id. */
  itemId: number;
  /** Original start (ISO) of a repeating event's occurrence; null otherwise. */
  occurrence: string | null;
  /** A task the user may not change: no "done" button. */
  viewOnly?: boolean;
  /** Scheduled by the snooze button: left alone by the scheduler until it fires. */
  snooze?: boolean;
}

/** What the user did with a reminder: tapped it, or one of its buttons. */
export type ReminderAction = 'open' | 'snooze' | 'done';

/** Button titles, in the user's language. */
export interface ReminderActionTitles {
  snoozeEvent: string;
  snoozeTask: string;
  done: string;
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
  /** Registers the reminder buttons (events: snooze; tasks: done, snooze). */
  registerActions(titles: ReminderActionTitles): Promise<void>;
  pending(): Promise<DeviceReminder[]>;
  schedule(reminders: DeviceReminder[]): Promise<void>;
  cancel(ids: number[]): Promise<void>;
  /** The user tapped a reminder or one of its buttons. */
  onAction(handler: (action: ReminderAction, reminder: DeviceReminder) => void): void;
  /** The app came back to the foreground. */
  onResume(handler: () => void): void;
}

export const CHANNEL_ID = 'event-reminders';
const ACTION_TYPES: Record<ReminderKind, string> = {
  event: 'event-reminder',
  task: 'task-reminder',
};
const VIEW_ONLY_TASK = 'view-only-task-reminder';

type Extra = Record<string, unknown> | undefined;

/** The reminder stored in a notification's `extra` (older ones only had `eventId`). */
function fromNotification(notification: {
  id: number;
  title: string;
  body: string;
  extra?: Extra;
}): DeviceReminder {
  const extra = notification.extra ?? {};
  return {
    id: notification.id,
    at: Number(extra['at'] ?? 0),
    title: notification.title,
    body: notification.body,
    kind: extra['kind'] === 'task' ? 'task' : 'event',
    itemId: Number(extra['itemId'] ?? extra['eventId'] ?? 0),
    occurrence: typeof extra['occurrence'] === 'string' ? extra['occurrence'] : null,
    ...(extra['viewOnly'] ? { viewOnly: true } : {}),
    ...(extra['snooze'] ? { snooze: true } : {}),
  };
}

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
      registerActions: async (titles) => {
        await LocalNotifications.registerActionTypes({
          types: [
            {
              id: ACTION_TYPES.event,
              actions: [{ id: 'snooze', title: titles.snoozeEvent }],
            },
            {
              id: ACTION_TYPES.task,
              actions: [
                { id: 'done', title: titles.done },
                { id: 'snooze', title: titles.snoozeTask },
              ],
            },
            {
              id: VIEW_ONLY_TASK,
              actions: [{ id: 'snooze', title: titles.snoozeTask }],
            },
          ],
        });
      },
      pending: async () =>
        (await LocalNotifications.getPending()).notifications.map(fromNotification),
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
            actionTypeId: reminder.viewOnly ? VIEW_ONLY_TASK : ACTION_TYPES[reminder.kind],
            extra: {
              kind: reminder.kind,
              itemId: reminder.itemId,
              occurrence: reminder.occurrence,
              at: reminder.at,
              viewOnly: !!reminder.viewOnly,
              snooze: !!reminder.snooze,
            },
          })),
        });
      },
      cancel: async (ids) => {
        if (!ids.length) return;
        await LocalNotifications.cancel({ notifications: ids.map((id) => ({ id })) });
      },
      onAction: (handler) => {
        void LocalNotifications.addListener('localNotificationActionPerformed', (performed) => {
          const reminder = fromNotification(performed.notification);
          if (!reminder.itemId) return;
          const action = performed.actionId;
          handler(action === 'snooze' || action === 'done' ? action : 'open', reminder);
        });
      },
      onResume: (handler) => {
        void App.addListener('resume', handler);
      },
    }),
  },
);
