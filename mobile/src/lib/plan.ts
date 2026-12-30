// The rules of a session: which block it's in, when it changes, and whether
// apps are locked. Pure functions of a session and a time, so the answer is
// the same after the app has been asleep for an hour.
//
// modules/ontask-lock/ios/LockSession.swift is the same thing for iOS to run
// while the app is closed. test/cases.json holds both to the same answers.

export interface Rhythm {
  focusMin: number;
  breakMin: number;
  longMin: number;
  longEvery: number; // a long break after every N blocks, 0 for never
}

export interface Note {
  title: string;
  body: string;
}

export interface Segment {
  phase: 'focus' | 'break';
  start: number;
  end: number;
  block: number; // 1 for the first focus block; a break has its block's number
  long: boolean;
  note?: Note; // the notification when it starts
}

export interface Session {
  id: string;
  task: string;
  source: 'phone' | 'latent' | 'computer';
  startedAt: number;
  segments: Segment[];
  blocks: number | null; // how many are planned; null when the computer just keeps going
  openEnded: boolean; // no set length: count up instead of down
  auto: boolean; // started by Latent opening, not by hand
  // When Latent was left. Its clock stops then, so ours does too. Null while
  // it's open, or when we don't hear from it. For the computer's session, when
  // it was paused there.
  latentClosedAt: number | null;
  otherLock?: boolean; // another app locks this phone, so OnTask only keeps time
  endNote?: Note;
}

export type Phase = 'focus' | 'break' | 'paused' | 'over';

export interface Status {
  phase: Phase;
  locked: boolean;
  index: number; // the segment it's in
  left: number; // ms until this segment ends
  progress: number; // 0 to 1 through this segment
}

const MIN = 60_000;
export const PAUSE_LIMIT_MS = 15 * MIN; // Latent keeps a paused session for 15 minutes
export const GLANCE_MS = 2 * MIN; // Latent opened and left again: never a session
export const OPEN_LIMIT_MS = 3 * 60 * MIN; // an open-ended block unlocks on its own after this
const COMPUTER_BLOCKS_AHEAD = 3;

export const RHYTHMS = {
  pomodoro: { focusMin: 25, breakMin: 5, longMin: 15, longEvery: 4 },
  sprint: { focusMin: 15, breakMin: 3, longMin: 10, longEvery: 4 },
  fiftyTwo: { focusMin: 52, breakMin: 17, longMin: 17, longEvery: 0 },
  deep: { focusMin: 90, breakMin: 20, longMin: 20, longEvery: 0 },
} satisfies Record<string, Rhythm>;
export type RhythmId = keyof typeof RHYTHMS | 'custom';

const breakAfter = (r: Rhythm, block: number) => {
  const long = r.longEvery > 0 && block % r.longEvery === 0;
  return { long, minutes: long ? r.longMin : r.breakMin };
};

// Focus blocks with a break between each. The last block ends the session.
export function buildSegments(r: Rhythm, blocks: number, startAt: number): Segment[] {
  const out: Segment[] = [];
  let at = startAt;
  for (let block = 1; block <= blocks; block++) {
    out.push({ phase: 'focus', start: at, end: (at += r.focusMin * MIN), block, long: false });
    if (block === blocks) break;
    const { long, minutes } = breakAfter(r, block);
    out.push({ phase: 'break', start: at, end: (at += minutes * MIN), block, long });
  }
  return out;
}

export const totalMs = (r: Rhythm, blocks: number) => buildSegments(r, blocks, 0).at(-1)?.end ?? 0;

export interface ComputerTimer {
  phase: 'focus' | 'break';
  endsAt: number | null;
  phaseStartedAt: number | null;
  blocksDone: number;
  isLong: boolean;
  focusMin?: number | null;
  breakMin?: number | null;
  longMin?: number | null;
  longEvery?: number | null;
  blocks?: number | null; // where it stops, when the session was started on a phone
}

// The computer's session as this phone should follow it. It looks a few blocks
// ahead, so the lock keeps time when the phone can't hear from the computer,
// and then opens rather than staying shut on old news.
//
// Paused there, the clock stops here as it does when Latent is left: apps stay
// locked for a while, then open.
export function fromComputer(s: { id: string; task: string; startedAt: number; timer: ComputerTimer | null; pausedAt?: number | null }): Session {
  const t = s.timer;
  const base = { id: s.id, task: s.task, source: 'computer' as const, startedAt: s.startedAt, auto: false, latentClosedAt: s.pausedAt ?? null, blocks: t?.blocks ?? null };
  if (!t || t.endsAt === null) {
    const start = t?.phaseStartedAt ?? s.startedAt;
    return { ...base, openEnded: true, segments: [{ phase: 'focus', start, end: start + OPEN_LIMIT_MS, block: (t?.blocksDone ?? 0) + 1, long: false }] };
  }
  const onBreak = t.phase === 'break';
  let block = onBreak ? Math.max(1, t.blocksDone) : t.blocksDone + 1;
  const segments: Segment[] = [{ phase: t.phase, start: t.phaseStartedAt ?? t.endsAt, end: t.endsAt, block, long: onBreak && t.isLong }];
  if (t.focusMin && t.breakMin) {
    const r = { focusMin: t.focusMin, breakMin: t.breakMin, longMin: t.longMin || t.breakMin, longEvery: t.longEvery || 0 };
    let at = t.endsAt;
    let phase: 'focus' | 'break' = t.phase;
    const ahead = t.blocks ? t.blocks * 2 : COMPUTER_BLOCKS_AHEAD * 2;
    while (segments.length < ahead) {
      if (t.blocks && phase === 'focus' && block >= t.blocks) break;
      phase = phase === 'focus' ? 'break' : 'focus';
      if (phase === 'focus') segments.push({ phase, start: at, end: (at += r.focusMin * MIN), block: ++block, long: false });
      else {
        const { long, minutes } = breakAfter(r, block);
        segments.push({ phase, start: at, end: (at += minutes * MIN), block, long });
      }
    }
  }
  return { ...base, openEnded: false, segments };
}

// When our clock stopped because Latent was left. Leaving during a break stops
// nothing until the break ends: then the next block waits for Latent.
export function pausedAt(s: Session): number | null {
  if (s.latentClosedAt === null) return null;
  const closed = s.latentClosedAt;
  const block = s.segments.find((g) => g.phase === 'focus' && g.end > closed);
  return block ? Math.max(closed, block.start) : null;
}

// The moment the session is over, however it gets there.
export function endsAt(s: Session): number {
  const last = s.segments.at(-1)?.end ?? s.startedAt;
  if (s.auto && s.latentClosedAt !== null && s.latentClosedAt - s.startedAt < GLANCE_MS) return s.latentClosedAt;
  const paused = pausedAt(s);
  return paused === null ? last : paused + PAUSE_LIMIT_MS;
}

export const pausedOnComputer = (s: Session) => s.source === 'computer' && s.latentClosedAt !== null;

export function statusAt(s: Session, now: number): Status {
  if (now >= endsAt(s)) return { phase: 'over', locked: false, index: s.segments.length - 1, left: 0, progress: 1 };
  const paused = pausedAt(s);
  const isPaused = paused !== null && now >= paused;
  const at = isPaused ? paused : now;
  const index = Math.max(0, s.segments.findIndex((g) => g.end > at));
  const g = s.segments[index];
  return {
    phase: isPaused ? 'paused' : g.phase,
    locked: isPaused || g.phase === 'focus',
    index,
    left: g.end - at,
    progress: Math.min(1, Math.max(0, (at - g.start) / (g.end - g.start))),
  };
}

// Every future moment the lock might need to change.
export function changesAfter(s: Session, now: number): number[] {
  const end = endsAt(s);
  return [...new Set([...s.segments.map((g) => g.start), end])].filter((t) => t > now && t <= end).sort((a, b) => a - b);
}

// The paused block moves whole, so its length and the time served stay right.
const shift = (s: Session, from: number, by: number): Session => ({
  ...s,
  segments: s.segments.map((g) => (g.end > from ? { ...g, start: g.start + by, end: g.end + by } : g)),
});

export const latentClosed = (s: Session, at: number): Session => (s.latentClosedAt === null ? { ...s, latentClosedAt: at } : s);

// Latent is open again: pick up where the clock stopped.
export function latentOpened(s: Session, at: number): Session {
  const paused = pausedAt(s);
  const open = { ...s, latentClosedAt: null };
  return paused !== null && at > paused ? shift(open, paused, at - paused) : open;
}

// End the current block or break now, and bring everything after it forward.
export function cutShort(s: Session, now: number): Session {
  const { index, phase } = statusAt(s, now);
  if (phase === 'over') return s;
  const by = now - s.segments[index].end;
  return {
    ...s,
    segments: s.segments.map((g, i) => (i < index ? g : i === index ? { ...g, end: now } : { ...g, start: g.start + by, end: g.end + by })),
  };
}

// Focus time actually served, for the summary.
export function focusedMs(s: Session, now: number): number {
  const paused = pausedAt(s);
  const until = Math.min(now, endsAt(s), paused ?? Infinity);
  return s.segments.filter((g) => g.phase === 'focus').reduce((sum, g) => sum + Math.max(0, Math.min(until, g.end) - g.start), 0);
}
