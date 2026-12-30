// A session started on the computer. It takes the whole screen until it's
// answered, so a tap on the notification lands on one question: start here too?

import { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';
import { fmtDur, fmtTime } from '@/lib/format';
import * as lock from '@/lib/lock';
import { fromComputer, statusAt } from '@/lib/plan';
import * as store from '@/lib/store';
import { locked, space } from '@/lib/theme';
import { useNow } from '@/lib/useNow';
import { Target } from './Target';
import { Button, Buttons, Page, Tone, Txt } from './ui';

export function Invite() {
  const data = store.useData();
  const now = useNow(1000);
  const offer = store.offered(data);
  const computer = data.settings.computer?.name ?? 'your computer';
  // The answer arrives a moment after the app opens.
  const ended = !offer && data.remote.status === 'connected';
  useEffect(() => {
    if (!data.settings.computer) store.decline(); // unpaired since: nothing to ask about
  }, [data.settings.computer]);

  if (!offer) {
    return (
      <Tone colors={locked}>
        <StatusBar style="light" />
        <Page footer={<Button kind="secondary" title={ended ? 'Close' : 'Not now'} onPress={store.decline} />}>
          <View style={{ flex: 1, justifyContent: 'center', gap: space.xs }}>
            <Txt as="heading">{ended ? 'That session is over' : data.remote.status === 'disconnected' ? `Can’t reach ${computer}` : `Connecting to ${computer}`}</Txt>
            <Txt muted>{ended ? `It ended on ${computer}.` : 'Both need to be on the same Wi-Fi.'}</Txt>
          </View>
        </Page>
      </Tone>
    );
  }

  const session = fromComputer(offer);
  const status = statusAt(session, now);
  const onBreak = status.phase === 'break';
  const until = fmtTime(session.segments[status.index].end);
  return (
    <Tone colors={locked}>
      <StatusBar style="light" />
      <Page
        footer={
          <Buttons>
            <Button flex title="Confirm" onPress={store.follow} />
            <Button flex kind="secondary" title="Not now" onPress={store.decline} />
          </Buttons>
        }
      >
        <Txt as="small" muted>
          Timer started on {computer}
        </Txt>
        <Txt as="heading" numberOfLines={3} style={{ marginTop: space.xs }}>
          {offer.untitled ? 'Start it here too?' : offer.task}
        </Txt>
        <View style={{ flex: 1, minHeight: 280, alignItems: 'center', justifyContent: 'center' }}>
          <Target size={220} rings={session.blocks ?? 4} done={0} progress={session.openEnded ? 1 : status.progress} colors={locked} label={`Block ${session.segments[status.index].block}`} />
        </View>
        <Txt as="strong">{session.openEnded ? 'No set length' : `${onBreak ? 'On a break' : 'Focus'} until ${until}, ${fmtDur(status.left)} left`}</Txt>
        <Txt muted style={{ marginTop: space.xs }}>
          {locks(data, onBreak)}
        </Txt>
      </Page>
    </Tone>
  );
}

function locks(data: ReturnType<typeof store.useData>, onBreak: boolean) {
  if (!lock.canLock) return 'Confirm to start the timer on this phone.';
  if (store.standsDown(data, 'computer')) return 'Confirm to start the timer. Your other app does the locking.';
  return onBreak ? 'Confirm, and apps lock when the break ends.' : 'Confirm, and apps lock until your break.';
}
