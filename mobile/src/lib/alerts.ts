// Sound, vibration and scheduled notifications. Notifications are what make
// alerts work while OnTask is in the background; in the foreground the app
// plays its own chime instead, so foreground notifications are silenced.

import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { changesAfter, endsAt, type Session } from './plan.ts';

const native = Platform.OS !== 'web';
const CHANNEL = 'focus-alerts';

let player: AudioPlayer | null = null;

export async function setupAlerts(): Promise<void> {
  if (native) {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: false,
        shouldShowList: true,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
    });
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(CHANNEL, {
        name: 'Focus alerts',
        // eslint-disable-next-line import/namespace -- re-exported through `export *`, which the rule can't follow
        importance: Notifications.AndroidImportance.HIGH,
        sound: 'default',
        vibrationPattern: [0, 200, 120, 200],
      });
    }
  }
  await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'mixWithOthers' }).catch(() => {});
}

export async function ensureNotificationPermission(): Promise<boolean> {
  if (!native) return false;
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const asked = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } });
  return asked.granted;
}

export async function scheduleAt(id: string, at: number, title: string, body: string, sound = true): Promise<void> {
  if (!native) return;
  await Notifications.cancelScheduledNotificationAsync(id).catch(() => {});
  if (at <= Date.now() + 1000) return;
  await Notifications.scheduleNotificationAsync({
    identifier: id,
    content: { title, body, ...(sound ? { sound: 'default' } : {}) },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(at), channelId: CHANNEL },
  }).catch(() => {});
}

export async function notifyNow(title: string, body: string, sound = true): Promise<void> {
  if (!native) return;
  await Notifications.scheduleNotificationAsync({
    content: { title, body, ...(sound ? { sound: 'default' } : {}) },
    trigger: null,
  }).catch(() => {});
}

export async function cancel(...ids: string[]): Promise<void> {
  if (!native) return;
  await Promise.all(ids.map((id) => Notifications.cancelScheduledNotificationAsync(id).catch(() => {})));
}

// Every block and break ahead, for when iOS isn't running the schedule itself.
const SEGMENT_IDS = Array.from({ length: 24 }, (_, i) => `segment-${i}`);

export async function scheduleSession(s: Session | null, sound: boolean): Promise<void> {
  await cancel(...SEGMENT_IDS);
  if (!s) return;
  const upcoming = new Set(changesAfter(s, Date.now()));
  const notes = [...s.segments.map((g) => ({ at: g.start, note: g.note })), { at: endsAt(s), note: s.endNote }];
  await Promise.all(notes.slice(0, SEGMENT_IDS.length).map(({ at, note }, i) => (note && upcoming.has(at) ? scheduleAt(SEGMENT_IDS[i], at, note.title, note.body, sound) : null)));
}

export function chime(): void {
  try {
    player ??= createAudioPlayer(require('../../assets/sounds/chime.wav'));
    player.seekTo(0);
    player.play();
  } catch {
    // Audio can fail (e.g. web before any user gesture); the alert still shows.
  }
}

export function buzz(kind: 'alert' | 'tap' | 'lock' = 'alert'): void {
  if (!native) return;
  if (kind === 'lock') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
  else if (kind === 'tap') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  else Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
}
