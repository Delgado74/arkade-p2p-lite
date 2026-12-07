# arkade-p2p-lite

[![Android APK](https://github.com/Delgado74/arkade-p2p-lite/actions/workflows/android.yml/badge.svg)](https://github.com/Delgado74/arkade-p2p-lite/actions/workflows/android.yml)
[![Escrow artifact](https://github.com/Delgado74/arkade-p2p-lite/actions/workflows/escrow.yml/badge.svg)](https://github.com/Delgado74/arkade-p2p-lite/actions/workflows/escrow.yml)

Cliente Android **client-only** para intercambiar sats por fiat (CUP, USD, EUR)
usando **Arkade** como escrow y **Nostr** como transporte. Es un prototipo
educativo en **mutinynet**; no es producción y no hay mainnet.

## Modelo

- El vendedor de sats fondea un covenant Arkade compilado con destinos fijos.
- El comprador de fiat paga fuera de la app y avisa por DM NIP-17.
- El vendedor de sats es la autoridad de liberación y firma el `complete`.
- Tras el timeout, el vendedor puede `cancel` y recuperar el input completo.
- No hay árbitro ni backend operado por el proyecto. Las claves y la mnemónica
  permanecen en el dispositivo, cifradas en el vault local.

## Documentación

- Especificación: [`specs/001-android-p2p-fiat-client/spec.md`](specs/001-android-p2p-fiat-client/spec.md)
- Plan: [`specs/001-android-p2p-fiat-client/plan.md`](specs/001-android-p2p-fiat-client/plan.md)
- Tareas: [`specs/001-android-p2p-fiat-client/tasks.md`](specs/001-android-p2p-fiat-client/tasks.md)
- Guía de build y ejecución: [`specs/001-android-p2p-fiat-client/quickstart.md`](specs/001-android-p2p-fiat-client/quickstart.md)
- Constitución: [`.specify/memory/constitution.md`](.specify/memory/constitution.md)

## Build del APK

El APK se compila **solo en GitHub Actions** (Node 22, JDK 17, Android SDK):

1. `Actions -> Escrow artifact -> Run workflow` para verificar el programa
   compilado (`npm run compile:escrow -- --check`).
2. `Actions -> Android APK -> Run workflow` para generar y descargar el APK.

El artifact `arkade-p2p-lite-release-*` se descarga desde la página del run, en
la sección **Artifacts**. Es un APK release firmado con el keystore de depuración
(para pruebas), con el bundle JS embebido y solo `arm64-v8a`: se instala y
arranca sin Metro.

No se commitean `android/`, `node_modules/`, keystores ni archivos `.env`.
El contrato `contracts/escrow.ark` se copia del escrow oficial de Arkade y no
debe editarse: cualquier cambio produce una nueva dirección y una nueva versión.

## Desarrollo local (opcional)

```bash
cd arkade-p2p-lite
npm ci
npx tsc --noEmit
npm run lint
npm test
npm run compile:escrow -- --check
```

El build del APK no requiere instalar Android, Java ni Gradle en local.

## Estado

v0.3.1. Implementadas US1–US9: creación/importación de billetera, libro de
órdenes NIP-69, toma y términos, fondeo verificado, aviso de pago fiat,
liberación, timeout/cancel, recuperación con outbox persistente, tasas de
referencia BTC/fiat con caché de una hora, y reputación numérica opcional
(1–5) firmada en Nostr.

v0.3.3 añade la **atestación de árbitro** (kind 38385) y el botón para
publicarla desde Cuenta, que ata el npub del árbitro a su clave Arkade.

v0.3.2 introduce el **contrato v2 con panel de tres árbitros** (ramas
`resolve1..3`, cualquier árbitro libera al comprador) y el acuerdo v2. Es una
entrega intermedia: todavía no hay UI de disputa y el panel es el de
demostración (`src/constants/arbiters.ts`), con claves de juguete. No uses esta
versión con sats reales ni la mezcles con escrows de 0.3.1: cambia el
`programHash`.

v0.3.1 añade la **clave pública Arkade con huella** en Cuenta: es el valor que
un árbitro publica en su atestación y el que un comprador compara con la lista
curada. El spike de arbitraje 1-de-3 (ramas `resolve` por árbitro, validado en
mutinynet) está documentado en `research.md` (D17) y en
`arkade-p2p-lite/contracts/spike/README.md`; todavía no forma parte del flujo
de la app.

Validado en mutinynet con dos dispositivos: liberación (`complete`), cancelación
tras el timeout, reinicio de la app y captura de txids. La tasa es solo
informativa; las órdenes siguen siendo a precio fijo y el escrow no cambia.
Queda como comprobación opcional la biometría en Android 10.
