// Running alongside Latent. Latent has no public connection, so iPhone's own
// Shortcuts automations tell OnTask when it opens and closes.

import { router } from 'expo-router';
import { Linking, View } from 'react-native';
import { Button, LinkRow, Page, Rows, Steps, SwitchRow, Txt } from '@/components/ui';
import { ago } from '@/lib/format';
import * as lock from '@/lib/lock';
import { rhythmOf, updateSettings, useData } from '@/lib/store';
import { space } from '@/lib/theme';
import { useNow } from '@/lib/useNow';

export default function LatentScreen() {
  const { settings, lock: status } = useData();
  const now = useNow(10_000);
  const { focusMin, breakMin } = rhythmOf(settings);
  const heard = status?.latentSeen ?? null;

  return (
    <Page modal footer={settings.latent && lock.canLock ? <Button kind={heard ? 'secondary' : 'primary'} title="Open Shortcuts" onPress={() => Linking.openURL('shortcuts://').catch(() => {})} /> : undefined}>
      <View style={{ gap: space.l }}>
        <Txt muted>Latent records you. OnTask locks every app for each block and opens them on your break.</Txt>
        <Rows>
          <SwitchRow label="Use with Latent" value={settings.latent} onChange={(latent) => updateSettings({ latent })} />
          {settings.latent && lock.canLock ? (
            <SwitchRow label="Start when Latent opens" hint={heard ? undefined : 'Needs the connection below'} value={settings.latentAutoStart} onChange={(latentAutoStart) => updateSettings({ latentAutoStart })} />
          ) : null}
          {settings.latent && lock.canLock ? (
            <SwitchRow label="Latent locks every app" hint="Then OnTask won’t. If it locks a few, leave this off." value={settings.latentLock} onChange={(latentLock) => updateSettings({ latentLock })} />
          ) : null}
          {settings.latent && lock.canLock && !settings.latentLock && !settings.otherLock && !status?.kept ? <LinkRow label="Keep Latent open" value="Needed" onPress={() => router.push('/locking')} /> : null}
        </Rows>

        {settings.latent ? (
          <>
            <View style={{ gap: space.s }}>
              <Txt as="strong">In Latent</Txt>
              <Txt>
                Choose Pomodoro with {focusMin} minutes of focus and {breakMin} of break.{settings.latentLock ? '' : ' Turn off its own app blocking, or those apps can stay locked on your breaks.'}
              </Txt>
            </View>
            {lock.canLock ? (
              <View style={{ gap: space.s }}>
                <Txt as="strong">{heard ? `Connected. Last heard ${ago(now - heard)}.` : 'Connect them'}</Txt>
                <Txt muted>So both clocks stop when you leave Latent and start again when you’re back.</Txt>
                <Steps
                  steps={[
                    'In Shortcuts, open Automation, tap +, then App.',
                    'Choose Latent, tick Is Opened, and pick Run Immediately.',
                    'Add the OnTask action “Latent opened”.',
                    'Do the same again with Is Closed and “Latent closed”.',
                  ]}
                />
              </View>
            ) : (
              <Txt muted>Here, OnTask keeps its own clock beside Latent’s. Start both together.</Txt>
            )}
          </>
        ) : null}
      </View>
    </Page>
  );
}
