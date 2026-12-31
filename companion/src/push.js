// Notifications for a phone with OnTask closed. iOS stops a closed app from
// listening on the Wi-Fi, so these go through Expo's push service and Apple.
// They say that a session started or ended, never what it's about.

const URL = 'https://exp.host/--/api/v2/push/send';
const MESSAGES = {
  started: { title: 'OnTask started on your computer', body: 'Tap to confirm and start it here too.', ttl: 15 * 60 },
  // contentAvailable wakes the app to unlock without a tap.
  ended: { title: 'Session ended on your computer', body: 'If an app is still locked, tap to open it.', ttl: 4 * 3600, contentAvailable: true },
};

export const isPushToken = (t) => typeof t === 'string' && /^Expo(nent)?PushToken\[[\w-]{1,100}\]$/.test(t);

// Resolves to 'gone' when the app was deleted and the token is dead.
export async function sendPush(token, kind, id, { fetch = globalThis.fetch } = {}) {
  const res = await fetch(URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ to: token, sound: 'default', priority: 'high', channelId: 'focus-alerts', data: { kind, id }, ...MESSAGES[kind] }),
    signal: AbortSignal.timeout(5000),
  });
  const reply = await res.json().catch(() => null);
  const ticket = Array.isArray(reply?.data) ? reply.data[0] : reply?.data;
  if (ticket?.status === 'ok') return 'sent';
  if (ticket?.details?.error === 'DeviceNotRegistered') return 'gone';
  throw new Error(ticket?.details?.error ?? reply?.errors?.[0]?.code ?? `HTTP ${res.status}`);
}
