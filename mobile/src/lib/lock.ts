// Locking apps. On the installed iPhone app this is Apple's Screen Time, and
// iOS keeps the schedule itself while OnTask is closed. Everywhere else apps
// can't be locked, and OnTask falls back to notifications.

import native, { type NativeLockStatus } from '../../modules/ontask-lock';
import type { Session } from './plan.ts';

export type LockStatus = NativeLockStatus;
export const canLock = native !== null;

export const readStatus = (): LockStatus | null => native?.status() ?? null;

export const chosenCount = (s: LockStatus | null) => (s ? s.apps + s.categories + s.sites : 0);

// Whether a focus block really locks anything.
export const isReady = (s: LockStatus | null) => s?.access === 'approved' && chosenCount(s) > 0;

export function describe(s: LockStatus | null): string {
  if (!s) return 'Not available here';
  if (s.access !== 'approved') return 'Set up';
  const parts = [
    [s.apps, 'app', 'apps'],
    [s.categories, 'category', 'categories'],
    [s.sites, 'site', 'sites'],
  ] as const;
  const text = parts.filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
  return text.join(', ') || 'Choose apps';
}

export const requestAccess = async () => (await native?.requestAccess()) ?? 'denied';
export const pickApps = async () => (await native?.pickApps()) ?? false;

export function apply(session: Session | null): void {
  native?.apply(session && JSON.stringify(session));
}

export function setLatentPlan(plan: Session | null): void {
  native?.setLatentPlan(plan && JSON.stringify(plan));
}

// What iOS has been running. Latent opening or closing changes it while the
// app is asleep.
export function runningSession(): Session | null {
  const json = native?.session();
  if (!json) return null;
  const s = JSON.parse(json) as Session;
  return { ...s, latentClosedAt: s.latentClosedAt ?? null }; // Swift leaves out nulls
}
