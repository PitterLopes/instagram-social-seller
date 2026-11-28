import type { Db } from "@/db/client";
import { getSetting, setSetting } from "@/db/queries/settings";
import { formatsFor, type Locale } from "./i18n";
import { logger } from "./logger";

const log = logger("fx");
const KEY = "fx.usdbrl";
const MAX_AGE_MS = 12 * 3_600_000;
/** Used only when no quote was ever fetched and none is set in the .env: shown as approximate. */
const LAST_RESORT = 5.5;

export type UsdBrl = { rate: number; at: string | null; source: "fixed" | "live" | "saved" | "approximate" };

/**
 * The dollar in reais, so every cost on the panel reads in both currencies. A fixed USD_BRL_RATE in the .env wins;
 * otherwise the day's quote (AwesomeAPI, no key) is kept in settings and refreshed every 12 hours. A failed fetch
 * falls back to the last saved quote, never blocks the page.
 */
export async function usdBrl(db: Db, options: { fixed?: number | null; fetchImpl?: typeof fetch; now?: Date } = {}): Promise<UsdBrl> {
  if (options.fixed && options.fixed > 0) return { rate: options.fixed, at: null, source: "fixed" };
  const now = options.now ?? new Date();
  const saved = getSetting<{ rate: number; at: string } | null>(db, KEY, null);
  if (saved && now.getTime() - new Date(saved.at).getTime() < MAX_AGE_MS) return { ...saved, source: "saved" };
  try {
    const response = await (options.fetchImpl ?? fetch)("https://economia.awesomeapi.com.br/json/last/USD-BRL", { signal: AbortSignal.timeout(2500) });
    if (!response.ok) throw new Error(`status ${response.status}`);
    const body = (await response.json()) as { USDBRL?: { bid?: string } };
    const rate = Number.parseFloat(body.USDBRL?.bid ?? "");
    if (!Number.isFinite(rate) || rate < 1 || rate > 20) throw new Error("no usable quote");
    const fresh = { rate, at: now.toISOString() };
    setSetting(db, KEY, fresh);
    return { ...fresh, source: "live" };
  } catch (error: unknown) {
    log.warn("dollar quote not fetched", { error: error instanceof Error ? error.message : String(error) });
    if (saved) return { ...saved, source: "saved" };
    return { rate: LAST_RESORT, at: null, source: "approximate" };
  }
}

/** "R$ 9,20" and "US$ 1,67" for one amount in dollars, written the reader's way; tiny amounts keep four decimals in dollars. */
export function money(valueUsd: number, fx: UsdBrl, locale: Locale = "pt"): { brl: string; usd: string } {
  const f = formatsFor(locale);
  return { brl: f.currency(valueUsd * fx.rate, "BRL"), usd: f.currency(valueUsd, "USD", valueUsd > 0 && valueUsd < 0.01 ? 4 : 2) };
}

/** One line under a cost: which quote converted it. */
export function quoteNote(fx: UsdBrl, locale: Locale = "pt"): string {
  const f = formatsFor(locale);
  const rate = f.currency(fx.rate, "BRL");
  const when = fx.at ? f.shortDateTime(fx.at) : null;
  if (locale === "en") {
    if (fx.source === "fixed") return `Dollar fixed in .env: ${rate}`;
    if (fx.source === "approximate") return `Approximate dollar (${rate}): today's quote didn't load`;
    return `Dollar at ${rate}${when ? `, quote of ${when}` : ""}`;
  }
  if (locale === "es") {
    if (fx.source === "fixed") return `Dólar fijo en el .env: ${rate}`;
    if (fx.source === "approximate") return `Dólar aproximado (${rate}): no cargó la cotización del día`;
    return `Dólar a ${rate}${when ? `, cotización del ${when}` : ""}`;
  }
  if (fx.source === "fixed") return `Dólar fixo no .env: ${rate}`;
  if (fx.source === "approximate") return `Dólar aproximado (${rate}): a cotação do dia não carregou`;
  return `Dólar a ${rate}${when ? `, cotação de ${when}` : ""}`;
}
