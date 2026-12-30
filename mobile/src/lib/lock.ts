// Locking apps. On the installed iPhone app this is Apple's Screen Time, and
// iOS keeps the schedule itself while OnTask is closed. Everywhere else apps
// can't be locked, and OnTask falls back to notifications.

import native, { type NativeLockStatus } from '../../modules/ontask-lock';
import type { Session } from './plan.ts';

export type LockStatus = NativeLockStatus;
export const canLock = native !== null;

export const readStatus = (): LockStatus | null => native?.status() ?? null;

// Whether a focus block really locks anything. There's no list to choose: it
// locks every app except the ones kept open.
export const isReady = (s: LockStatus | null) => s?.access === 'approved';

// iOS doesn't let one app see what another has locked, so whether something
// else already covers every app has to be asked. If it only covers some,
// OnTask locks everything as usual: two locks on one app do no harm.
export interface OtherLocks {
  otherLock: boolean; // an app like Opal is locking everything
  latentLock: boolean; // Latent is, during its sessions
}
export type StandDown = 'other' | 'latent' | 'keep-latent';

export function standDown(source: Session['source'], o: OtherLocks, s: LockStatus | null): StandDown | null {
  if (o.otherLock) return 'other';
  if (source !== 'latent') return null;
  if (o.latentLock) return 'latent';
  // Locking everything would lock Latent too, and it has to stay open to record.
  return s && s.kept === 0 ? 'keep-latent' : null;
}

export function describe(s: LockStatus | null, o: OtherLocks): string {
  if (!s) return 'Needs the full app';
  if (o.otherLock) return 'Another app';
  if (!isReady(s)) return 'Set up';
  return s.kept ? `All but ${s.kept}` : 'All apps';
}

export const requestAccess = async () => (await native?.requestAccess()) ?? 'denied';
export const pickKept = async () => (await native?.pickKept()) ?? false;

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
