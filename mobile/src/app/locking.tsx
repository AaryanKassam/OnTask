import { Linking, Platform, View } from 'react-native';
import { Button, Page, Rows, Steps, SwitchRow, Txt } from '@/components/ui';
import * as lock from '@/lib/lock';
import { chooseKept, setUpLock, updateSettings, useData } from '@/lib/store';
import { space } from '@/lib/theme';

// What the phone has built in, where OnTask can't lock apps itself.
const PINNING =
  Platform.OS === 'android'
    ? ['In Settings, search for “app pinning” and turn it on, with “Ask for PIN before unpinning”.', 'Open OnTask, then your recent apps.', 'Tap the OnTask icon above its card and choose Pin.']
    : ['In Settings, Accessibility, turn on Guided Access and set a passcode.', 'In OnTask, triple-click the side button and tap Start.', 'At your break, triple-click again and enter the passcode.'];

export default function LockingScreen() {
  const { lock: status, settings } = useData();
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

  const footer = settings.otherLock ? undefined : status?.access === 'denied' ? (
    <Button title="Open Settings" onPress={() => Linking.openSettings()} />
  ) : ready ? (
    <Button title={status?.kept ? 'Change what stays open' : 'Keep some apps open'} onPress={chooseKept} />
  ) : (
    <Button title="Turn on app lock" onPress={setUpLock} />
  );

  return (
    <Page modal footer={footer}>
      <View style={{ gap: space.l }}>
        <View style={{ gap: space.m }}>
          <Txt as="heading">{settings.otherLock ? 'Your other app does the locking' : !ready ? 'Lock every app while you focus' : status?.kept ? `Every app locks except ${status.kept}` : 'Every app locks while you focus'}</Txt>
          <Txt muted>
            {settings.otherLock
              ? 'OnTask keeps the timer and leaves your apps alone.'
              : status?.access === 'denied'
                ? 'Screen Time access is off for OnTask. Turn it on in Settings to lock apps.'
                : 'They all open again on your break. Keep open what you can’t be without, like Messages, music or Latent. Websites stay locked unless you add them too.'}
          </Txt>
          {!settings.otherLock && status?.access === 'undetermined' ? <Txt muted>iPhone will ask for Screen Time access first. OnTask can’t see which apps you have or how you use them.</Txt> : null}
          {status?.error ? <Txt muted>iPhone couldn’t schedule the last session, so nothing was locked. Starting again usually fixes it.</Txt> : null}
        </View>
        <Rows>
          <SwitchRow label="Another app locks everything" hint="Only if it locks every app. If it locks a few, leave this off." value={settings.otherLock} onChange={(otherLock) => updateSettings({ otherLock })} />
        </Rows>
      </View>
    </Page>
  );
}
