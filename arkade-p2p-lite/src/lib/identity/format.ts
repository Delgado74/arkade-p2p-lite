/**
 * Formato de claves públicas para la interfaz. No transforma secretos: solo
 * acorta hex ya público para poder compararlo a ojo con la lista curada.
 */
export function shortKey(hex: string, edge = 8): string {
  const clean = hex.trim().toLowerCase();
  if (clean.length <= edge * 2 + 1) return clean;
  return `${clean.slice(0, edge)}…${clean.slice(-edge)}`;
}
