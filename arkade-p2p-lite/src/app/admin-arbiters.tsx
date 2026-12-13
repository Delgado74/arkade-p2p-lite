import { useEffect, useState } from 'react';
import { Redirect, useRouter } from 'expo-router';
import { StyleSheet, Text } from 'react-native';
import { nip19 } from 'nostr-tools';
import {
  Button,
  Card,
  ErrorText,
  Field,
  Label,
  Loading,
  Muted,
  Screen,
  Subtitle,
  Title,
  colors,
} from '../components/ui';
import { AppHeader, BottomTabs } from '../components/AppHeader';
import { MAINTAINER_PUBKEY } from '../constants/arbiters';
import {
  embeddedArbiterList,
  resolveArbiterList,
  saveArbiterList,
  type ArbiterMember,
} from '../lib/arbiters/list';
import { errorMessage } from '../lib/errors';
import { useSession } from '../lib/session/SessionProvider';
import { getExecutor } from '../lib/storage/db';

type DraftArbiter = {
  name: string;
  npub: string;
  arkadePubkey: string;
};

const HEX64 = /^[0-9a-f]{64}$/;

function parseNostrKey(raw: string, label: string): string {
  const trimmed = raw.trim();
  if (HEX64.test(trimmed)) return trimmed;
  if (trimmed.startsWith('npub1')) {
    try {
      const decoded = nip19.decode(trimmed);
      if (decoded.type === 'npub' && typeof decoded.data === 'string') {
        return decoded.data;
      }
    } catch {
      // cae al error estándar
    }
  }
  throw new Error(`Clave Nostr inválida para ${label} (usa npub1… o 64 hex).`);
}

function toDraft(member: ArbiterMember): DraftArbiter {
  return {
    name: member.name,
    npub: nip19.npubEncode(member.pubkey),
    arkadePubkey: member.arkadePubkey,
  };
}

export default function AdminArbitersScreen() {
  const router = useRouter();
  const { status, hasWallet, wallet, nostr } = useSession();
  const [version, setVersion] = useState('2');
  const [sourceInfo, setSourceInfo] = useState('');
  const [drafts, setDrafts] = useState<[DraftArbiter, DraftArbiter, DraftArbiter]>(() => {
    const fallback = embeddedArbiterList().members;
    return [toDraft(fallback[0]), toDraft(fallback[1]), toDraft(fallback[2])];
  });
  const [publishing, setPublishing] = useState(false);
  const [publishedId, setPublishedId] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (status !== 'unlocked' || !nostr) return;
    let active = true;
    void (async () => {
      try {
        const db = await getExecutor();
        const resolved = await resolveArbiterList(db, () => nostr.fetchArbiterLists());
        if (!active) return;
        setVersion(String(resolved.list.version + 1));
        setSourceInfo(`Lista activa: v${resolved.list.version} (${resolved.source})`);
        setDrafts([
          toDraft(resolved.list.members[0]),
          toDraft(resolved.list.members[1]),
          toDraft(resolved.list.members[2]),
        ]);
      } catch {
        // Mantiene la lista embebida como punto de partida.
      }
    })();
    return () => {
      active = false;
    };
  }, [status, nostr]);

  if (status === 'loading') return <Loading />;
  if (status === 'locked') {
    return <Redirect href={hasWallet ? '/unlock' : '/welcome'} />;
  }

  const isMaintainer = wallet?.nostr.pubkey === MAINTAINER_PUBKEY;
  if (!isMaintainer) {
    return (
      <Screen header={<AppHeader active="settings" />} footer={<BottomTabs active="settings" />}>
        <Title>Acceso restringido</Title>
        <Subtitle>
          Solo la identidad del mantenedor puede publicar la lista curada de
          árbitros (evento kind 38386).
        </Subtitle>
        <Button label="Volver a configuración" onPress={() => router.back()} />
      </Screen>
    );
  }

  const updateDraft = (index: 0 | 1 | 2, patch: Partial<DraftArbiter>) => {
    setDrafts(prev => {
      const next: [DraftArbiter, DraftArbiter, DraftArbiter] = [
        { ...prev[0] },
        { ...prev[1] },
        { ...prev[2] },
      ];
      next[index] = { ...next[index], ...patch };
      return next;
    });
  };

  const onPublish = async () => {
    if (!nostr) return;
    setError('');
    setPublishedId('');
    setPublishing(true);
    try {
      const parsedVersion = Number(version);
      if (!Number.isInteger(parsedVersion) || parsedVersion <= 0) {
        throw new Error('La versión debe ser un entero positivo.');
      }
      const members: ArbiterMember[] = drafts.map((item, idx) => {
        const name = item.name.trim();
        if (!name || name.length > 32) {
          throw new Error(`Nombre inválido para el árbitro #${idx + 1}.`);
        }
        const pubkey = parseNostrKey(item.npub, name);
        const arkadePubkey = item.arkadePubkey.trim().toLowerCase();
        if (!HEX64.test(arkadePubkey)) {
          throw new Error(`Clave Arkade inválida (64 hex) para ${name}.`);
        }
        return { name, pubkey, arkadePubkey };
      });
      const sorted = [...members].sort((a, b) =>
        a.arkadePubkey < b.arkadePubkey ? -1 : 1
      ) as [ArbiterMember, ArbiterMember, ArbiterMember];

      const event = await nostr.publishArbiterList({
        version: parsedVersion,
        members: sorted,
      });
      const db = await getExecutor();
      await saveArbiterList(db, {
        version: parsedVersion,
        updatedAt: event.created_at,
        members: sorted,
      });
      setPublishedId(event.id);
      setVersion(String(parsedVersion + 1));
      setSourceInfo(`Lista activa: v${parsedVersion} (network)`);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPublishing(false);
    }
  };

  return (
    <Screen header={<AppHeader active="settings" />} footer={<BottomTabs active="settings" />}>
      <Title>Publicar árbitros (Admin)</Title>
      <Subtitle>
        Firma y publica el evento kind 38386 con el panel de 3 árbitros. Cada
        cliente verifica tu firma contra MAINTAINER_PUBKEY y rechaza versiones
        anteriores.
      </Subtitle>
      {sourceInfo ? <Muted>{sourceInfo}</Muted> : null}

      <Card>
        <Label>Versión de la lista (debe superar a la anterior)</Label>
        <Field
          value={version}
          onChangeText={setVersion}
          keyboardType="number-pad"
        />
      </Card>

      {([0, 1, 2] as const).map(index => (
        <Card key={index}>
          <Text style={styles.sectionTitle}>Árbitro #{index + 1}</Text>
          <Label>Nombre</Label>
          <Field
            value={drafts[index].name}
            onChangeText={text => updateDraft(index, { name: text })}
            placeholder="Ej. Ana"
          />
          <Label>Identidad Nostr (npub1… o 64 hex)</Label>
          <Field
            value={drafts[index].npub}
            onChangeText={text => updateDraft(index, { npub: text })}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Label>Clave pública Arkade (64 hex x-only)</Label>
          <Field
            value={drafts[index].arkadePubkey}
            onChangeText={text => updateDraft(index, { arkadePubkey: text })}
            autoCapitalize="none"
            autoCorrect={false}
          />
        </Card>
      ))}

      <ErrorText>{error}</ErrorText>
      {publishedId ? (
        <Text style={styles.ok}>
          Lista publicada en relays (evento {publishedId.slice(0, 16)}…).
        </Text>
      ) : null}

      <Button
        label={publishing ? 'PUBLICANDO…' : 'FIRMAR Y PUBLICAR LISTA (38386)'}
        disabled={publishing}
        onPress={onPublish}
      />
      <Button
        label="Volver"
        variant="secondary"
        onPress={() => router.back()}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  sectionTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  ok: { color: colors.success, fontSize: 13 },
});
