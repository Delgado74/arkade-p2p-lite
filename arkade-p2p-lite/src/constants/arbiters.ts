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
