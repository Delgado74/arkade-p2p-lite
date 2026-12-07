/**
 * Panel de demostración de v0.4 (T104/T105). Sustituye temporalmente a la
 * lista firmada de árbitros (T107) y a las etiquetas de la orden (T108).
 *
 * Las tres claves se derivan de:
 *   sha256("arkade-p2p:demo-arbiter:v1:1")
 *   sha256("arkade-p2p:demo-arbiter:v1:2")
 *   sha256("arkade-p2p:demo-arbiter:v1:3")
 * y se ordenan de forma ascendente, como exige el acuerdo.
 *
 * Al ser reproducibles por cualquiera, este panel NO ofrece protección real:
 * es solo para mutinynet y para pruebas. La lista curada lo reemplaza antes de
 * cualquier uso serio.
 */
export const DEMO_PANEL = {
  arbiterArkadePubkeys: [
    '6d595fcda27dd69278feb6b1ac5411d1f09fdee492d60e91ce4bd17ffa4dcb79',
    '7e937ad333d818b0752dc109db5fa3ca706d71c852d60173e4698c8c88c41dc5',
    'd085f4ac037b15d67d7ff9c90831671b293a5f26a99e31a4c3dcb895a0b58720',
  ] as [string, string, string],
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
