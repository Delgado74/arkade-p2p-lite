/**
 * Árbitros de demostración de v0.4.
 *
 * Las tres claves se derivan de:
 *   sha256("arkade-p2p:demo-arbiter:v1:1")   → Ana
 *   sha256("arkade-p2p:demo-arbiter:v1:2")   → Braulio
 *   sha256("arkade-p2p:demo-arbiter:v1:3")   → Carmen
 *
 * En cada una, la clave Nostr y la clave Arkade son la misma clave x-only; la
 * atestación ata el npub a sí mismo, que es válido pero redundante. Al ser
 * reproducibles por cualquiera, este panel NO ofrece protección real: es solo
 * para mutinynet, para el tutorial y para el E2E. La lista curada lo reemplaza
 * antes de cualquier uso serio.
 */
export type DemoArbiter = {
  name: string;
  pubkey: string;
  arkadePubkey: string;
};

export const DEMO_ARBITERS: readonly DemoArbiter[] = [
  {
    name: 'Braulio',
    pubkey:
      '6d595fcda27dd69278feb6b1ac5411d1f09fdee492d60e91ce4bd17ffa4dcb79',
    arkadePubkey:
      '6d595fcda27dd69278feb6b1ac5411d1f09fdee492d60e91ce4bd17ffa4dcb79',
  },
  {
    name: 'Ana',
    pubkey:
      '7e937ad333d818b0752dc109db5fa3ca706d71c852d60173e4698c8c88c41dc5',
    arkadePubkey:
      '7e937ad333d818b0752dc109db5fa3ca706d71c852d60173e4698c8c88c41dc5',
  },
  {
    name: 'Carmen',
    pubkey:
      'd085f4ac037b15d67d7ff9c90831671b293a5f26a99e31a4c3dcb895a0b58720',
    arkadePubkey:
      'd085f4ac037b15d67d7ff9c90831671b293a5f26a99e31a4c3dcb895a0b58720',
  },
] as const;

/** Claves del panel en orden ascendente, como las exige el acuerdo. */
export const DEMO_PANEL = {
  arbiterArkadePubkeys: [
    '6d595fcda27dd69278feb6b1ac5411d1f09fdee492d60e91ce4bd17ffa4dcb79',
    '7e937ad333d818b0752dc109db5fa3ca706d71c852d60173e4698c8c88c41dc5',
    'd085f4ac037b15d67d7ff9c90831671b293a5f26a99e31a4c3dcb895a0b58720',
  ] as [string, string, string],
} as const;

/** Kind y dirección del evento de lista firmada (v0.4). */
export const ARBITER_LIST_KIND = 38386;
export const ARBITER_LIST_D = 'arkade-p2p:arbiters:mutinynet';
export const ARBITER_LIST_TAG = 'arkade-p2p-arbiters';

/**
 * Lista de respaldo embebida en el APK. Se usa cuando no hay red y no existe
 * caché. No lleva firma: la confianza viene del binario, igual que la npub del
 * mantenedor. Su `version` es la mínima; cualquier lista firmada válida la
 * reemplaza.
 */
export const EMBEDDED_ARBITER_LIST = {
  version: 1,
  updatedAt: 1_765_000_000,
  members: DEMO_ARBITERS,
} as const;

/**
 * npub del mantenedor que firma la lista curada de árbitros (T107). Está
 * embebida en el APK: si cambia, hace falta una build nueva. Es pública.
 *
 * Valor aportado por el operador desde su cliente Nostr el 2026-12-07. El
 * cliente lo mostró como hex; se guarda también la forma `npub1…` para que la
 * UI y los scripts no tengan que codificar cada vez.
 */
export const MAINTAINER_PUBKEY =
  '0124b6d640293ebd2655cf25d252e7f576d2de52e7bb9851aea6b7b3917968e5';

export const MAINTAINER_NPUB =
  'npub1qyjtd4jq9ylt6fj4eujay5h874md9hjju7aes5dw56mm8ytedrjsmm845d';
