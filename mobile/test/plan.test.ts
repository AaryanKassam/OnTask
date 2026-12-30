import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as plan from '../src/lib/plan.ts';

const MIN = 60_000;
const BASE = 1_800_000_000_000;
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const { sessions, cases } = JSON.parse(read('./cases.json'));

for (const c of cases) {
  test(c.name, () => {
    let s: plan.Session = {
      id: 'x', task: '', source: 'latent', startedAt: BASE, blocks: null, openEnded: false, auto: c.auto, latentClosedAt: null,
      segments: sessions[c.session].map(([phase, start, end]: ['focus' | 'break', number, number], i: number) => ({ phase, start: BASE + start * MIN, end: BASE + end * MIN, block: Math.floor(i / 2) + 1, long: false })),
    };
    let last = BASE;
    for (const [minute, action] of c.steps) {
      last = BASE + minute * MIN;
      s = action === 'closed' ? plan.latentClosed(s, last) : plan.latentOpened(s, last);
    }
    for (const [minute, phase, locked] of c.checks) {
      const got = plan.statusAt(s, BASE + minute * MIN);
      assert.deepEqual([got.phase, got.locked], [phase, locked], `minute ${minute}`);
    }
    assert.deepEqual(plan.changesAfter(s, last).map((t) => (t - BASE) / MIN), c.changes);
  });
}

const phone = (r: plan.Rhythm, blocks: number): plan.Session => ({ id: 'p', task: 't', source: 'phone', startedAt: BASE, blocks, openEnded: false, auto: false, latentClosedAt: null, segments: plan.buildSegments(r, blocks, BASE) });

test('blocks and breaks, with the long break in its place and none at the end', () => {
  const s = phone(plan.RHYTHMS.pomodoro, 5);
  assert.equal(s.segments.length, 9);
  assert.deepEqual(s.segments.filter((g) => g.phase === 'break').map((g) => (g.end - g.start) / MIN), [5, 5, 5, 15]);
  assert.equal(s.segments.at(-1)!.phase, 'focus');
  assert.equal(plan.totalMs(plan.RHYTHMS.pomodoro, 1), 25 * MIN);
});

test('taking a break early, and skipping one, bring the rest forward', () => {
  const s = phone(plan.RHYTHMS.pomodoro, 2);
  const early = plan.cutShort(s, BASE + 10 * MIN);
  assert.equal(plan.statusAt(early, BASE + 10 * MIN).phase, 'break');
  assert.equal(plan.statusAt(early, BASE + 15 * MIN).phase, 'focus');
  assert.equal(plan.focusedMs(early, BASE + 15 * MIN), 10 * MIN);
  const skipped = plan.cutShort(early, BASE + 11 * MIN);
  assert.equal(plan.statusAt(skipped, BASE + 11 * MIN).phase, 'focus');
  assert.equal(plan.endsAt(skipped), BASE + 36 * MIN);
});

test('time away from Latent is not focus time', () => {
  const s = plan.latentOpened(plan.latentClosed({ ...phone(plan.RHYTHMS.pomodoro, 1), source: 'latent' }, BASE + 10 * MIN), BASE + 14 * MIN);
  assert.equal(plan.focusedMs(s, BASE + 20 * MIN), 16 * MIN);
  assert.equal(plan.statusAt(s, BASE + 14 * MIN).progress, 10 / 25);
});

test('a session the phone started ends after its last block', () => {
  const timer = { phase: 'focus' as const, phaseStartedAt: BASE, endsAt: BASE + 25 * MIN, blocksDone: 0, isLong: false, ...plan.RHYTHMS.pomodoro, blocks: 4 };
  const s = plan.fromComputer({ id: 'c', task: 't', startedAt: BASE, timer });
  assert.equal(plan.endsAt(s), BASE + 115 * MIN);
  assert.equal(s.segments.at(-1)!.phase, 'focus');
  assert.equal(s.blocks, 4);
});

test('following the computer: looks ahead, then opens rather than staying locked on old news', () => {
  const timer = { phase: 'focus' as const, phaseStartedAt: BASE, endsAt: BASE + 25 * MIN, blocksDone: 3, isLong: false, ...plan.RHYTHMS.pomodoro };
  const s = plan.fromComputer({ id: 'c', task: 't', startedAt: BASE, timer });
  assert.equal(s.segments[1].long, true, 'the fourth block earns the long break');
  assert.equal(plan.statusAt(s, BASE + 41 * MIN).phase, 'focus');
  assert.equal(s.segments.at(-1)!.phase, 'break');
  assert.equal(plan.statusAt(s, BASE + 24 * 60 * MIN).locked, false);
});

test('following an older companion that doesn’t send the lengths still ends the block', () => {
  const s = plan.fromComputer({ id: 'c', task: 't', startedAt: BASE, timer: { phase: 'focus', phaseStartedAt: BASE, endsAt: BASE + 25 * MIN, blocksDone: 0, isLong: false } });
  assert.equal(plan.statusAt(s, BASE + 25 * MIN).phase, 'over');
});

test('Flowtime and no timer count up, and let go after three hours', () => {
  for (const timer of [null, { phase: 'focus' as const, phaseStartedAt: BASE, endsAt: null, blocksDone: 0, isLong: false }]) {
    const s = plan.fromComputer({ id: 'c', task: 't', startedAt: BASE, timer });
    assert.equal(s.openEnded, true);
    assert.equal(plan.statusAt(s, BASE + 179 * MIN).locked, true);
    assert.equal(plan.statusAt(s, BASE + 180 * MIN).locked, false);
  }
});

test('paused on the computer: the clock stands still, apps stay locked for 15 minutes, then open', () => {
  const timer = { phase: 'focus' as const, phaseStartedAt: BASE, endsAt: BASE + 25 * MIN, blocksDone: 0, isLong: false, ...plan.RHYTHMS.pomodoro };
  const s = plan.fromComputer({ id: 'c', task: 't', startedAt: BASE, timer, pausedAt: BASE + 10 * MIN });
  assert.equal(plan.pausedOnComputer(s), true);
  assert.deepEqual([plan.statusAt(s, BASE + 20 * MIN).phase, plan.statusAt(s, BASE + 20 * MIN).left, plan.statusAt(s, BASE + 20 * MIN).locked], ['paused', 15 * MIN, true]);
  assert.equal(plan.statusAt(s, BASE + 25 * MIN).locked, false);
  assert.equal(plan.pausedOnComputer(plan.fromComputer({ id: 'c', task: 't', startedAt: BASE, timer })), false);
});
