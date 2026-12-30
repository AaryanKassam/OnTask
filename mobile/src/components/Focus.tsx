// In a session. Green edge to edge while apps are locked, paper when they're
// open, so the phone's state can be read from across the desk.

import { useEffect } from 'react';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import Animated, { interpolateColor, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fmtClock, fmtTime } from '@/lib/format';
import * as lock from '@/lib/lock';
import { pausedOnComputer, statusAt, type Session, type Status } from '@/lib/plan';
import * as store from '@/lib/store';
import { gutter, locked, motion, space, useColors } from '@/lib/theme';
import { useNow } from '@/lib/useNow';
import { LockIcon } from './icons';
import { Target } from './Target';
import { Thoughts } from './Thoughts';
import { Button, Buttons, HoldButton, TextButton, Tone, Txt, useTone } from './ui';

const PLACEHOLDER_RINGS = 4; // a computer's session doesn't say how many blocks are planned

export function Focus({ session }: { session: Session }) {
  const now = useNow(500);
  const data = store.useData();
  const held = pausedOnComputer(session);
  const live = statusAt(session, now);
  // Paused on the computer: the clock as it was, for as long as it takes.
  const status: Status = held ? { ...statusAt(session, session.latentClosedAt!), phase: 'paused', locked: live.locked } : live;
  const open = !status.locked;
  const paper = useColors();
  const colors = open ? paper : locked;
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const still = useReducedMotion();

  const shade = useSharedValue(open ? 0 : 1);
  useEffect(() => {
    shade.value = still ? Number(!open) : withTiming(Number(!open), motion.settle);
  }, [open, still, shade]);
  const background = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(shade.value, [0, 1], [paper.paper, locked.paper]) }));

  // Keep the screen on during focus, so the phone can sit on the desk as the timer.
  const awake = data.settings.keepAwake && status.phase === 'focus';
  useEffect(() => {
    if (!awake) return;
    activateKeepAwakeAsync('focus').catch(() => {});
    return () => {
      Promise.resolve(deactivateKeepAwake('focus')).catch(() => {});
    };
  }, [awake]);

  const segment = session.segments[status.index];
  const planned = session.blocks !== null;
  const blocks = session.blocks ?? PLACEHOLDER_RINGS;
  const done = planned ? segment.block - 1 : (segment.block - 1) % PLACEHOLDER_RINGS;
  // A focus ring fills. A break empties the ring just earned.
  const progress = session.openEnded ? 1 : status.phase === 'break' ? 1 - status.progress : status.progress;
  const size = Math.min(width * 0.7, height * 0.36, 320);

  return (
    <Tone colors={colors}>
      <StatusBar style={open ? 'auto' : 'light'} />
      <Animated.View style={[{ flex: 1 }, background]}>
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, paddingTop: insets.top + space.m, paddingBottom: insets.bottom + space.m, paddingHorizontal: gutter }}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
        >
          <Txt as="small" muted>
            {waiting(session) && status.phase === 'paused' ? 'Waiting for Latent' : heading(status, segment.long)}
            {session.openEnded ? '' : `, block ${segment.block}${planned ? ` of ${blocks}` : ''}`}
          </Txt>
          <Txt as="heading" numberOfLines={2} style={{ marginTop: space.xs }}>
            {session.task}
          </Txt>

          <View style={{ flex: 1, minHeight: size + space.xl, alignItems: 'center', justifyContent: 'center' }}>
            <Target size={size} rings={blocks} done={done} progress={progress} open={status.phase === 'break'} colors={colors} label={`Block ${segment.block}, ${Math.round(status.progress * 100)}% done`} />
          </View>

          <Clock ms={session.openEnded ? segment.end - segment.start - status.left : status.left} />
          <LockLine session={session} status={status} lockStatus={data.lock} settings={data.settings} />

          <View style={{ marginTop: space.l, gap: space.m }}>
            <Thoughts />
            <Buttons>
              {held ? <Button flex title="Resume" onPress={store.resume} /> : null}
              {status.phase === 'break' ? <Button flex title="Back to it" onPress={store.skipBreak} /> : null}
              {status.phase === 'focus' && (!planned || segment.block < blocks) ? <HoldButton flex title="Hold for a break" onDone={store.takeBreak} /> : null}
              <HoldButton flex title="Hold to end" onDone={store.end} />
            </Buttons>
          </View>
        </ScrollView>
      </Animated.View>
    </Tone>
  );
}

// Digits all the same width, so they don't shuffle as they count. The colon
// keeps its own, or it floats between them.
function Clock({ ms }: { ms: number }) {
  const parts = fmtClock(ms).split(':');
  return (
    <Txt as="time" numberOfLines={1} adjustsFontSizeToFit>
      {parts.map((part, i) => (
        <Text key={i}>
          {i ? ':' : ''}
          <Text style={{ fontVariant: ['tabular-nums'] }}>{part}</Text>
        </Text>
      ))}
    </Txt>
  );
}

// Started here, but Latent hasn't opened yet.
const waiting = (s: Session) => s.latentClosedAt === s.startedAt;

function heading({ phase }: Status, long: boolean) {
  if (phase === 'paused') return 'Paused';
  if (phase === 'break') return long ? 'Long break' : 'Break';
  return 'Focus';
}

// The one line that matters: are apps locked, and until when.
function LockLine({ session, status, lockStatus, settings }: { session: Session; status: Status; lockStatus: lock.LockStatus | null; settings: store.Settings }) {
  const t = useTone();
  const until = fmtTime(session.segments[status.index].end);
  if (pausedOnComputer(session)) return <Txt style={{ marginTop: space.xs }}>{status.locked && lock.isReady(lockStatus) && !session.otherLock ? 'Paused on your computer. Your apps stay locked for up to 15 minutes.' : 'Paused on your computer.'}</Txt>;
  if (status.phase === 'paused') {
    const text = waiting(session) ? 'Open Latent and press record to start.' : 'Your clock stopped with Latent’s. Open it to carry on.';
    return <Txt style={{ marginTop: space.xs }}>{text}</Txt>;
  }
  if (session.otherLock && lock.canLock) {
    if (session.source === 'latent' && lockStatus?.kept === 0 && !settings.latentLock && !settings.otherLock) {
      return (
        <View style={{ marginTop: space.xs, alignItems: 'flex-start' }}>
          <TextButton title="No apps are locked. Keep Latent open first." onPress={() => router.push('/locking')} />
        </View>
      );
    }
    return <Txt muted style={{ marginTop: space.xs }}>{`${settings.otherLock ? 'Your other app' : 'Latent'} does the locking${session.openEnded ? '' : `. Until ${until}`}`}</Txt>;
  }
  if (!lock.isReady(lockStatus)) {
    if (!lock.canLock || status.phase === 'break') return <Txt muted style={{ marginTop: space.xs }}>{session.openEnded ? 'No set length' : `Until ${until}`}</Txt>;
    return (
      <View style={{ marginTop: space.xs, alignItems: 'flex-start' }}>
        <TextButton title="No apps are locked. Turn on app lock." onPress={() => router.push('/locking')} />
      </View>
    );
  }
  return (
    <View style={{ marginTop: space.xs, flexDirection: 'row', alignItems: 'center', gap: space.s }}>
      <LockIcon color={status.locked ? t.ink : t.off} open={!status.locked} />
      <Txt>{status.locked ? (session.openEnded ? 'All apps locked' : `All apps locked until ${until}`) : `Apps open until ${until}`}</Txt>
    </View>
  );
}
