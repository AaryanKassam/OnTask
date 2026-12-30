// Sound, vibration and scheduled notifications. Notifications are what make
// alerts work while OnTask is in the background; in the foreground the app
// plays its own chime instead, so foreground notifications are silenced.

import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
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

// Where the computer can send notifications while OnTask is closed. Null in
// Expo Go, which can't receive them, and until the app has an Expo project.
export async function pushToken(): Promise<string | null> {
  if (!native || isRunningInExpoGo()) return null;
  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId || !(await Notifications.getPermissionsAsync()).granted) return null;
  return Notifications.getExpoPushTokenAsync({ projectId }).then(
    (t) => t.data,
    () => null, // offline: asked again the next time it connects
  );
}

// What a notification from the computer is about.
export interface News {
  kind: 'started' | 'ended';
  id: string;
}

export function readNews(data: unknown): News | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if ((d.kind === 'started' || d.kind === 'ended') && typeof d.id === 'string') return { kind: d.kind, id: d.id };
  // In the background, iOS hands the same thing over as text.
  for (const text of [d.dataString, d.body]) {
    if (typeof text !== 'string') continue;
    try {
      const news = readNews(JSON.parse(text));
      if (news) return news;
    } catch {
      // not ours
    }
  }
  return null;
}

// Calls back when one is tapped, including the tap that opened the app.
export function onNewsTapped(fn: (news: News) => void): () => void {
  if (!native) return () => {};
  const take = (r: Notifications.NotificationResponse | null) => {
    const news = readNews(r?.notification.request.content.data);
    if (news) fn(news);
  };
  take(Notifications.getLastNotificationResponse());
  Notifications.clearLastNotificationResponse(); // or a reload would answer it again
  const sub = Notifications.addNotificationResponseReceivedListener(take);
  return () => sub.remove();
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

export async function notifyNow(title: string, body: string, sound = true, news?: News): Promise<void> {
  if (!native) return;
  await Notifications.scheduleNotificationAsync({
    content: { title, body, ...(sound ? { sound: 'default' } : {}), ...(news ? { data: { ...news } } : {}) },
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
