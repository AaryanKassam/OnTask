import { Linking, Platform, View } from 'react-native';
import { Button, Page, Steps, Txt } from '@/components/ui';
import * as lock from '@/lib/lock';
import { chooseApps, setUpLock, useData } from '@/lib/store';
import { space } from '@/lib/theme';

// What the phone has built in, where OnTask can't lock apps itself.
const PINNING =
  Platform.OS === 'android'
    ? ['In Settings, search for “app pinning” and turn it on, with “Ask for PIN before unpinning”.', 'Open OnTask, then your recent apps.', 'Tap the OnTask icon above its card and choose Pin.']
    : ['In Settings, Accessibility, turn on Guided Access and set a passcode.', 'In OnTask, triple-click the side button and tap Start.', 'At your break, triple-click again and enter the passcode.'];

export default function LockingScreen() {
  const { lock: status } = useData();
  const ready = lock.isReady(status);

  if (!lock.canLock) {
    return (
      <Page modal>
        <View style={{ gap: space.m }}>
          <Txt as="heading">Keep this phone on OnTask</Txt>
          <Txt muted>{Platform.OS === 'android' ? 'OnTask can lock apps on iPhone only for now. Android can hold you in one app itself:' : 'Locking apps needs the installed OnTask app, not Expo Go. Until then, iPhone can hold you in one app itself:'}</Txt>
          <Steps steps={PINNING} />
        </View>
      </Page>
    );
  }

  return (
    <Page modal footer={status?.access === 'denied' ? <Button title="Open Settings" onPress={() => Linking.openSettings()} /> : <Button title={ready ? 'Change apps' : 'Choose apps'} onPress={ready ? chooseApps : setUpLock} />}>
      <View style={{ gap: space.m }}>
        <Txt as="heading">{ready ? `${lock.describe(status)} locked during focus` : 'Lock the apps that pull you away'}</Txt>
        <Txt muted>
          {status?.access === 'denied'
            ? 'Screen Time access is off for OnTask. Turn it on in Settings to lock apps.'
            : 'They lock when a block starts and all open again on your break. Leave Latent and your music out.'}
        </Txt>
        {status?.access === 'undetermined' ? <Txt muted>iPhone will ask for Screen Time access first. OnTask can’t see which apps you choose or how you use them.</Txt> : null}
        {status?.error ? <Txt muted>iPhone couldn’t schedule the last session, so nothing was locked. Starting again usually fixes it.</Txt> : null}
      </View>
    </Page>
  );
}
