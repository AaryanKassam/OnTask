// Pair this phone with a computer, once. Scanning the code in Chrome does it
// all; the phone can be renamed there afterwards.

import { CameraView, useCameraPermissions } from 'expo-camera';
import Constants from 'expo-constants';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Linking, View } from 'react-native';
import { Button, Field, Page, Txt, useTone } from '@/components/ui';
import * as store from '@/lib/store';
import { radius, space } from '@/lib/theme';

const leave = () => (router.canGoBack() ? router.back() : router.replace('/'));

export default function PairScreen() {
  const params = useLocalSearchParams();
  const { loaded } = store.useData();
  return loaded ? <Pair initial={store.parsePairingLink(params)} /> : <Page>{null}</Page>;
}

function Step({ title, text, children, footer }: { title: string; text?: string; children?: ReactNode; footer: ReactNode }) {
  return (
    <Page footer={<View style={{ gap: space.s }}>{footer}</View>}>
      <View style={{ paddingTop: space.l, gap: space.m }}>
        <Txt as="heading">{title}</Txt>
        {text ? <Txt muted>{text}</Txt> : null}
        {children}
      </View>
    </Page>
  );
}

function Pair({ initial }: { initial: store.PairingLink | null }) {
  const t = useTone();
  const { pairing, remote, settings, scanned } = store.useData();
  const [chosen, setLink] = useState<store.PairingLink | null>(null);
  const link = chosen ?? scanned;
  const [name, setName] = useState(settings.computer?.phoneName ?? store.DEFAULT_NAME);
  const [mode, setMode] = useState<'scan' | 'type'>('scan');

  // The router brought the link here itself.
  const arrived = initial ? JSON.stringify(initial) : null;
  useEffect(() => {
    if (!arrived) return;
    store.takeLink(JSON.parse(arrived), false);
    router.setParams({ h: undefined, i: undefined, p: undefined, c: undefined, n: undefined });
  }, [arrived]);

  if (pairing) {
    const failed = remote.status === 'error' || remote.status === 'disconnected';
    const startOver = () => {
      store.cancelPairing();
      store.dropScanned();
      setLink(null);
    };
    if (!failed) {
      return (
        <Step title={`Pairing with ${pairing.computerName}`} footer={<Button kind="secondary" title="Cancel" onPress={startOver} />}>
          <ActivityIndicator color={t.accentInk} style={{ alignSelf: 'flex-start' }} />
        </Step>
      );
    }
    return (
      <Step
        title={remote.status === 'error' ? 'That code didn’t match' : `Can’t reach ${pairing.computerName}`}
        text={remote.status === 'error' ? 'Open the phones page in Chrome and scan the code it shows now.' : 'Check that both are on the same Wi-Fi and Chrome is open. Some school networks keep devices apart; a phone hotspot works.'}
        footer={<Button title="Try again" onPress={startOver} />}
      />
    );
  }

  if (settings.computer && !link) {
    return <Step title={`Paired with ${settings.computer.name}`} text="They find each other on their own from now on." footer={<Button title="Done" onPress={() => router.replace('/')} />} />;
  }

  if (link) {
    return (
      <Step
        title={`Pair with ${link.computerName}`}
        text={settings.computer ? `This replaces ${settings.computer.name}.` : 'This is the name you’ll see in Chrome.'}
        footer={
          <>
            <Button
              title="Pair"
              disabled={!name.trim()}
              onPress={() => {
                store.pairWith(link, name);
                setLink(null);
              }}
            />
            <Button kind="secondary" title="Cancel" onPress={() => { store.dropScanned(); leave(); }} />
          </>
        }
      >
        <Field label="Phone name" big value={name} onChangeText={setName} placeholder={store.DEFAULT_NAME} maxLength={40} selectTextOnFocus />
      </Step>
    );
  }

  const scan = (l: store.PairingLink) => (settings.computer ? setLink(l) : store.pairWith(l, store.DEFAULT_NAME));
  return mode === 'scan' ? <Scanner onLink={scan} onType={() => setMode('type')} /> : <Manual onLink={scan} onScan={() => setMode('scan')} />;
}

const WHERE = 'In Chrome, click OnTask, then Phone.';

function Scanner({ onLink, onType }: { onLink: (l: store.PairingLink) => void; onType: () => void }) {
  const t = useTone();
  const [permission, ask] = useCameraPermissions();
  const [bad, setBad] = useState(false);
  const others = (
    <>
      <Button kind="secondary" title="Type it in" onPress={onType} />
      <Button kind="secondary" title="Cancel" onPress={leave} />
    </>
  );
  if (!permission?.granted) {
    // Once refused, iPhone won't ask again; only Settings can change it.
    const refused = permission && !permission.canAskAgain;
    return (
      <Step
        title="Scan the code in Chrome"
        text={refused ? `${WHERE} The camera is off for OnTask, so turn it on in Settings or type the code in.` : WHERE}
        footer={
          <>
            <Button title={refused ? 'Open Settings' : 'Use the camera'} onPress={() => (refused ? Linking.openSettings() : ask())} />
            {others}
          </>
        }
      />
    );
  }
  return (
    <Step title="Scan the code in Chrome" text={bad ? 'That isn’t an OnTask code.' : WHERE} footer={others}>
      <View style={{ height: 340, borderRadius: radius, overflow: 'hidden', backgroundColor: t.track }}>
        <CameraView
          style={{ flex: 1 }}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => {
            const link = store.pairingLinkFromUrl(data);
            if (link) onLink(link);
            else setBad(true);
          }}
        />
      </View>
    </Step>
  );
}

// In Expo Go the app itself comes from the computer, so its address is known.
const servedFrom = /^\d+\.\d+\.\d+\.\d+/.exec(Constants.expoConfig?.hostUri ?? '')?.[0] ?? '';

function Manual({ onLink, onScan }: { onLink: (l: store.PairingLink) => void; onScan: () => void }) {
  const [host, setHost] = useState(servedFrom === '127.0.0.1' ? '' : servedFrom);
  const [code, setCode] = useState('');
  const next = () => {
    const h = host.trim();
    const isIp = /^\d+\.\d+\.\d+\.\d+(:\d+)?$/.test(h);
    onLink({ host: isIp ? '' : h, ip: isIp ? h : '', port: 4517, code: code.trim(), computerName: 'your computer' });
  };
  return (
    <Step
      title="Type it in"
      text={`${WHERE} The address and code are under the QR code.`}
      footer={
        <>
          <Button title="Pair" disabled={!host.trim() || !code.trim()} onPress={next} />
          <Button kind="secondary" title="Scan instead" onPress={onScan} />
        </>
      }
    >
      <Field label="Address" placeholder="Address, like MacBook-Air.local" value={host} onChangeText={setHost} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
      <Field label="Pairing code" placeholder="Code, like K7Q4MX" value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} />
    </Step>
  );
}
