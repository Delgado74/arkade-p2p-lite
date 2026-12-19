/**
 * Marcas de tiempo para medir el arranque.
 *
 * Se activan en desarrollo o con `EXPO_PUBLIC_STARTUP_LOG=1` en un build de
 * prueba. En producción `mark()` retorna antes de tocar el reloj, así que no
 * añade coste al arranque. Las marcas se leen con `adb logcat -s ReactNativeJS`
 * o en la consola de Metro.
 */

const ENABLED =
  process.env.NODE_ENV !== 'production' ||
  process.env.EXPO_PUBLIC_STARTUP_LOG === '1';

/** Reloj monótono cuando existe; `Date.now()` como respaldo. */
export function now(): number {
  return typeof performance !== 'undefined' &&
    typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

const START = now();

export function mark(label: string, detail?: unknown): void {
  if (!ENABLED) return;
  const elapsed = Math.round(now() - START);
  if (detail === undefined) {
    console.log(`[startup] +${elapsed}ms ${label}`);
  } else {
    console.log(`[startup] +${elapsed}ms ${label}`, detail);
  }
}
