import { getDb } from "@/db/client";
import { getPause, getSetting } from "@/db/queries/settings";
import { monthlySpendUsd } from "@/db/queries/ai";
import { env } from "@/lib/env";
import { money, usdBrl } from "@/lib/fx";
import type { Locale } from "@/lib/i18n";
import { togglePauseAction, toggleSendAction } from "../actions";
import { Badge, Button } from "./ui";

export const dynamic = "force-dynamic";

const TEXT = {
  pt: { paused: "Pausado", running: "Funcionando", real: "Mensagens saem de verdade", sim: "Simulação: nada sai de verdade", chromePaused: "Chrome em pausa", ai: (spent: string, usd: string, budget: string) => `IA no mês: ${spent} (${usd}) de ${budget}`, sendOn: "Liga e desliga o envio real", sendEnv: "Para ligar, defina BROWSER_SEND_ENABLED=true no .env e reinicie", simulateOnly: "Só simular", turnOn: "Ligar envio real", pauseHint: "Para tudo na hora: comentários, mensagens e respostas", resume: "Retomar", pauseAll: "Pausar tudo" },
  en: { paused: "Paused", running: "Running", real: "Messages go out for real", sim: "Simulation: nothing goes out", chromePaused: "Chrome paused", ai: (spent: string, usd: string, budget: string) => `AI this month: ${spent} (${usd}) of ${budget}`, sendOn: "Turns real sending on and off", sendEnv: "To turn it on, set BROWSER_SEND_ENABLED=true in .env and restart", simulateOnly: "Simulate only", turnOn: "Turn real sending on", pauseHint: "Stops everything now: comments, messages and replies", resume: "Resume", pauseAll: "Pause everything" },
  es: { paused: "En pausa", running: "Funcionando", real: "Los mensajes salen de verdad", sim: "Simulación: no sale nada", chromePaused: "Chrome en pausa", ai: (spent: string, usd: string, budget: string) => `IA del mes: ${spent} (${usd}) de ${budget}`, sendOn: "Enciende y apaga el envío real", sendEnv: "Para encenderlo, pon BROWSER_SEND_ENABLED=true en el .env y reinicia", simulateOnly: "Solo simular", turnOn: "Encender envío real", pauseHint: "Detiene todo ya: comentarios, mensajes y respuestas", resume: "Reanudar", pauseAll: "Pausar todo" },
} satisfies Record<Locale, unknown>;

/** Always-visible health line: running or paused, real sending, the Chrome, and the month's AI cost in both currencies. */
export async function StatusStrip({ locale }: { locale: Locale }) {
  const t = TEXT[locale];
  const db = getDb();
  const e = env();
  const pause = getPause(db);
  const sendSwitch = getSetting<boolean>(db, "browser.sendEnabled", false);
  const browserPause = getSetting<{ paused: boolean; reason?: string }>(db, "browser.pause", { paused: false });
  const fx = await usdBrl(db, { fixed: e.USD_BRL_RATE });
  const month = monthlySpendUsd(db);
  const spent = money(month, fx, locale);
  const budget = money(e.OPENROUTER_MONTHLY_BUDGET_USD, fx, locale);
  const realSend = e.BROWSER_SEND_ENABLED && sendSwitch;
  return (
    <div className="border-t border-[var(--line)] bg-slate-50">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 px-4 py-2 text-sm">
        {pause.paused ? <Badge tone="bad">● {t.paused}{pause.reason ? `: ${pause.reason}` : ""}</Badge> : <Badge tone="ok">● {t.running}</Badge>}
        {realSend ? <Badge tone="neutral">{t.real}</Badge> : <Badge tone="accent">{t.sim}</Badge>}
        {browserPause.paused ? <Badge tone="warn">{t.chromePaused}{browserPause.reason ? `: ${browserPause.reason}` : ""}</Badge> : null}
        <Badge tone={month >= e.OPENROUTER_MONTHLY_BUDGET_USD * 0.8 ? "warn" : "neutral"}>{t.ai(spent.brl, spent.usd, budget.brl)}</Badge>
        <div className="ml-auto flex items-center gap-2">
          <form action={toggleSendAction}>
            <Button title={e.BROWSER_SEND_ENABLED ? t.sendOn : t.sendEnv}>{sendSwitch ? t.simulateOnly : t.turnOn}</Button>
          </form>
          <form action={togglePauseAction}>
            <Button tone={pause.paused ? "accent" : "bad"} title={t.pauseHint}>
              {pause.paused ? t.resume : t.pauseAll}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
