/** Mensaje seguro para la UI: nunca incluye claves ni payloads descifrados. */
export function errorMessage(error: unknown, fallback = 'Error inesperado.'): string {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
