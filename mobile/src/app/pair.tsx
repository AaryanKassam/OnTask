// Pair this phone with a computer, once. The code in Chrome opens this screen
// with everything filled in; all that's left is naming the phone.

import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Linking, Platform, View } from 'react-native';
import { Button, Field, Page, Txt, useTone } from '@/components/ui';
import * as store from '@/lib/store';
import { radius, space } from '@/lib/theme';

const DEFAULT_NAME = Platform.OS === 'android' ? 'My Android phone' : 'My iPhone';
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
  const { pairing, remote, settings } = store.useData();
  const known = !!initial && store.isSameComputer(initial);
  const [link, setLink] = useState(initial);
  const [name, setName] = useState(settings.computer?.phoneName ?? DEFAULT_NAME);
  const [mode, setMode] = useState<'scan' | 'type'>('scan');

  // Scanned again by a phone that's already paired: note the address and go.
  useEffect(() => {
    if (!initial || !known) return;
    store.refreshAddress(initial);
    router.replace('/');
  }, [initial, known]);

  if (pairing) {
    const failed = remote.status === 'error' || remote.status === 'disconnected';
    const startOver = () => {
      store.cancelPairing();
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
        title="Name this phone"
        text={`It shows up in Chrome on ${link.computerName}.`}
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
            <Button kind="secondary" title="Cancel" onPress={leave} />
          </>
        }
      >
        <Field label="Phone name" big value={name} onChangeText={setName} placeholder={DEFAULT_NAME} maxLength={40} selectTextOnFocus />
      </Step>
    );
  }

  return mode === 'scan' ? <Scanner onLink={setLink} onType={() => setMode('type')} /> : <Manual onLink={setLink} onScan={() => setMode('scan')} />;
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

function Manual({ onLink, onScan }: { onLink: (l: store.PairingLink) => void; onScan: () => void }) {
  const [host, setHost] = useState('');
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
          <Button title="Next" disabled={!host.trim() || !code.trim()} onPress={next} />
          <Button kind="secondary" title="Scan instead" onPress={onScan} />
        </>
      }
    >
      <Field label="Address" placeholder="Address, like MacBook-Air.local" value={host} onChangeText={setHost} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
      <Field label="Pairing code" placeholder="Code, like K7Q4MX" value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} />
    </Step>
  );
}
