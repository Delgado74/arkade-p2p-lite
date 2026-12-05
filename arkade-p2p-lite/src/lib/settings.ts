/**
 * Ajustes locales. Se guardan como JSON en la tabla `settings`; no contienen
 * secretos. Los valores por defecto son los del prototipo educativo.
 */
import {
  DEFAULT_ORDER_EXPIRY_MINUTES,
  DEFAULT_RELAYS,
  DEFAULT_TIMEOUT_SECONDS,
  MAX_PAYMENT_METHOD_LENGTH,
  MIN_TRADE_TIMEOUT_SECONDS,
} from '../constants/network';
import { currencySchema, type Currency } from './validation/schemas';
import { getSetting, setSetting } from './storage/repositories';
import type { SqlExecutor } from './storage/migrations';

export type AppSettings = {
  relays: string[];
  defaultCurrency: Currency;
  tradeTimeoutSeconds: number;
  orderExpiryMinutes: number;
  /**
   * Bloqueo de pantalla: pide la passphrase al abrir y autobloquea al volver
   * del segundo plano. En pruebas se puede desactivar desde Configuración.
   */
  requireUnlock: boolean;
  autoLockSeconds: number;
};

const SETTINGS_KEY = 'app.settings.v1';

export const DEFAULT_AUTO_LOCK_SECONDS = 10 * 60;

export const DEFAULT_SETTINGS: AppSettings = {
  relays: [...DEFAULT_RELAYS],
  defaultCurrency: 'CUP',
  tradeTimeoutSeconds: DEFAULT_TIMEOUT_SECONDS,
  orderExpiryMinutes: DEFAULT_ORDER_EXPIRY_MINUTES,
  requireUnlock: false,
  autoLockSeconds: DEFAULT_AUTO_LOCK_SECONDS,
};

const RELAY_PATTERN = /^wss?:\/\/[a-z0-9.-]+(:\d+)?(\/.*)?$/i;

export function sanitizeRelays(values: string[]): string[] {
  const unique = new Set<string>();
  for (const value of values) {
    const relay = value.trim();
    if (!relay) continue;
    if (!RELAY_PATTERN.test(relay)) {
      throw new Error(`Relay inválido: ${relay}`);
    }
    unique.add(relay);
  }
  if (unique.size === 0) {
    throw new Error('Configura al menos un relay.');
  }
  return [...unique];
}

export function normalizeSettings(input: Partial<AppSettings>): AppSettings {
  const merged = { ...DEFAULT_SETTINGS, ...input };
  return {
    relays: sanitizeRelays(merged.relays),
    defaultCurrency: currencySchema.parse(merged.defaultCurrency),
    tradeTimeoutSeconds: clampInt(
      merged.tradeTimeoutSeconds,
      MIN_TRADE_TIMEOUT_SECONDS,
      7 * 24 * 60 * 60,
      'El timeout debe estar entre 3 minutos y 7 días.'
    ),
    orderExpiryMinutes: clampInt(
      merged.orderExpiryMinutes,
      5,
      7 * 24 * 60,
      'La expiración debe estar entre 5 minutos y 7 días.'
    ),
    requireUnlock: merged.requireUnlock === true,
    // Fijo en 10 minutos: la UI ya no expone este valor.
    autoLockSeconds: DEFAULT_AUTO_LOCK_SECONDS,
  };
}

function clampInt(
  value: number,
  min: number,
  max: number,
  message: string
): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(message);
  }
  return value;
}

export async function loadSettings(db: SqlExecutor): Promise<AppSettings> {
  const raw = await getSetting(db, SETTINGS_KEY);
  if (!raw) return { ...DEFAULT_SETTINGS };
  try {
    return normalizeSettings(JSON.parse(raw) as Partial<AppSettings>);
  } catch {
    // Un ajuste corrupto no debe impedir abrir la app.
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(
  db: SqlExecutor,
  settings: AppSettings
): Promise<AppSettings> {
  const normalized = normalizeSettings(settings);
  await setSetting(db, SETTINGS_KEY, JSON.stringify(normalized));
  return normalized;
}

export const paymentMethodLimit = MAX_PAYMENT_METHOD_LENGTH;
