// Planning a session: what it's for, how long, and what gets locked. The
// target is the plan: one ring for each block.

import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { FadeInDown, LinearTransition } from 'react-native-reanimated';
import { fmtDur, fmtTime } from '@/lib/format';
import * as lock from '@/lib/lock';
import { totalMs, type RhythmId } from '@/lib/plan';
import * as store from '@/lib/store';
import { gutter, locked, motion, space } from '@/lib/theme';
import { useNow } from '@/lib/useNow';
import { SettingsIcon } from './icons';
import { Logo, Target } from './Target';
import { Thoughts } from './Thoughts';
import { Button, Buttons, Choices, Field, LinkRow, Page, Rows, Stepper, TextButton, Tone, Txt, useTone } from './ui';

const RHYTHMS: { value: RhythmId; label: string }[] = [
  { value: 'pomodoro', label: '25/5' },
  { value: 'sprint', label: '15/3' },
  { value: 'fiftyTwo', label: '52/17' },
  { value: 'deep', label: '90/20' },
  { value: 'custom', label: 'Custom' },
];

export function Start() {
  const t = useTone();
  const data = store.useData();
  const { settings, finished, thoughts } = data;
  const [task, setTask] = useState('');
  const now = useNow(20_000);
  const offer = store.offered(data);
  const length = totalMs(store.rhythmOf(settings), settings.blocks);

  return (
    <Page footer={<Button title={settings.latent ? 'Start with Latent' : 'Start'} onPress={() => store.start(task)} />}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
        <Logo colors={t} />
        <Txt as="strong" style={{ flex: 1, fontSize: 18 }}>
          OnTask
        </Txt>
        <Pressable accessibilityRole="button" accessibilityLabel="Settings" onPress={() => router.push('/settings')} hitSlop={12}>
          <SettingsIcon color={t.muted} />
        </Pressable>
      </View>

      {offer ? <Offer task={offer.task} computer={settings.computer?.name ?? 'your computer'} /> : null}
      {finished ? <Finished finished={finished} today={store.focusedToday(data)} /> : null}

      <Animated.View layout={LinearTransition.duration(motion.settle.duration)} style={{ marginTop: space.l, gap: space.m }}>
        <Txt as="heading">What are you working on?</Txt>
        <Field label="What are you working on?" big placeholder="CS 246 notes" value={task} onChangeText={setTask} maxLength={200} returnKeyType="done" />

        <View style={{ alignItems: 'center', paddingVertical: space.m, gap: space.m }}>
          <Target size={188} rings={settings.blocks} done={settings.blocks} colors={t} label={`${settings.blocks} focus blocks`} />
          <Txt muted style={{ textAlign: 'center' }}>
            {fmtDur(length)}, done at {fmtTime(now + length)}
          </Txt>
        </View>

        <Choices options={RHYTHMS} value={settings.rhythm} onChange={(rhythm) => store.updateSettings({ rhythm })} />
        <Rows>
          {settings.rhythm === 'custom' ? (
            <Animated.View entering={FadeInDown.duration(motion.quick.duration)}>
              <Stepper label="Focus minutes" value={settings.customFocusMin} min={5} max={180} step={5} onChange={(customFocusMin) => store.updateSettings({ customFocusMin })} />
              <Stepper label="Break minutes" value={settings.customBreakMin} min={1} max={60} onChange={(customBreakMin) => store.updateSettings({ customBreakMin })} />
            </Animated.View>
          ) : null}
          <Stepper label="Blocks" value={settings.blocks} min={1} max={store.MAX_BLOCKS} onChange={(blocks) => store.updateSettings({ blocks })} />
          <LinkRow label="Computer" value={computerState(data)} onPress={() => router.push(settings.computer ? '/settings' : '/pair')} />
          <LinkRow label="App lock" value={lock.describe(data.lock)} onPress={() => router.push('/locking')} />
          <LinkRow label="Latent" value={settings.latent ? 'On' : 'Off'} onPress={() => router.push('/latent')} />
        </Rows>
        {thoughts.some((th) => !th.done) ? <Thoughts title="Parked" readOnly /> : null}
      </Animated.View>
    </Page>
  );
}

function computerState({ settings, remote, active }: ReturnType<typeof store.useData>) {
  if (!settings.computer) return 'Pair';
  if (remote.status === 'connected') return active ? 'Connected' : 'Switched off';
  return remote.status === 'connecting' ? 'Connecting' : 'Not in reach';
}

// The computer is already in a session.
function Offer({ task, computer }: { task: string; computer: string }) {
  return (
    <Tone colors={locked}>
      <Animated.View entering={FadeInDown.duration(motion.settle.duration)} style={{ marginTop: space.l, marginHorizontal: -gutter, padding: gutter, gap: space.m, backgroundColor: locked.paper }}>
        <View style={{ gap: space.xs }}>
          <Txt as="small" muted>
            Running on {computer}
          </Txt>
          <Txt as="heading" numberOfLines={3}>
            {task}
          </Txt>
        </View>
        <Buttons>
          <Button flex title="Follow" onPress={store.follow} />
          <Button flex kind="secondary" title="Not now" onPress={store.decline} />
        </Buttons>
      </Animated.View>
    </Tone>
  );
}

function Finished({ finished, today }: { finished: store.Finished; today: number }) {
  const t = useTone();
  return (
    <Animated.View entering={FadeInDown.duration(motion.settle.duration)} style={{ marginTop: space.l, paddingBottom: space.m, borderBottomWidth: 1, borderColor: t.line, flexDirection: 'row', gap: space.m }}>
      <View style={{ flex: 1 }}>
        <Txt as="strong">{fmtDur(finished.focusedMs)} focused</Txt>
        <Txt muted numberOfLines={2}>
          {finished.task}
          {today > finished.focusedMs ? `. ${fmtDur(today)} today.` : ''}
        </Txt>
      </View>
      <TextButton title="Clear" onPress={store.dismissSummary} />
    </Animated.View>
  );
}
