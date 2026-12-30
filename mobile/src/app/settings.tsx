import { router } from 'expo-router';
import { Alert, Linking, Platform, View } from 'react-native';
import { Button, LinkRow, Page, Rows, SwitchRow, Txt } from '@/components/ui';
import * as lock from '@/lib/lock';
import { unpair, updateSettings, useData } from '@/lib/store';
import { space } from '@/lib/theme';

const PRIVACY_URL = 'https://github.com/AaryanKassam/OnTask/blob/main/docs/PRIVACY.md';

export default function SettingsScreen() {
  const { settings, remote, active, lock: lockStatus } = useData();
  const c = settings.computer;

  const confirmUnpair = () => {
    if (!c) return;
    if (Platform.OS === 'web') return unpair();
    Alert.alert(`Unpair from ${c.name}?`, 'You’d scan its code to pair again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Unpair', style: 'destructive', onPress: unpair },
    ]);
  };

  const link = remote.status !== 'connected' ? 'Not in reach. It reconnects when Chrome is open on the same Wi-Fi.' : active ? 'Connected' : 'Connected, but switched off for this phone in Chrome.';

  return (
    <Page modal>
      <View style={{ gap: space.l }}>
        <Rows title="Computer">
          {c ? (
            <View style={{ paddingVertical: space.m, gap: space.m }}>
              <View>
                <Txt as="strong">{c.name}</Txt>
                <Txt muted>{link}</Txt>
              </View>
              <Button kind="secondary" title="Unpair" onPress={confirmUnpair} />
            </View>
          ) : (
            <LinkRow label="Pair with Chrome on your Mac" onPress={() => router.push('/pair')} />
          )}
        </Rows>
        <Rows title="Sessions">
          <LinkRow label="App lock" value={lock.describe(lockStatus, settings)} onPress={() => router.push('/locking')} />
          <LinkRow label="Latent" value={settings.latent ? 'On' : 'Off'} onPress={() => router.push('/latent')} />
          <SwitchRow label="Keep the screen on" value={settings.keepAwake} onChange={(keepAwake) => updateSettings({ keepAwake })} />
          {lock.isReady(lockStatus) ? null : <SwitchRow label="Remind me when I leave" value={settings.leaveReminder} onChange={(leaveReminder) => updateSettings({ leaveReminder })} />}
        </Rows>
        <Rows title="Alerts">
          <SwitchRow label="Sound" value={settings.sound} onChange={(sound) => updateSettings({ sound })} />
          <SwitchRow label="Vibration" value={settings.vibration} onChange={(vibration) => updateSettings({ vibration })} />
        </Rows>
        <Rows>
          <LinkRow label="Privacy" onPress={() => Linking.openURL(PRIVACY_URL).catch(() => {})} />
        </Rows>
      </View>
    </Page>
  );
}
