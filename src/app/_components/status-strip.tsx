import { getDb } from "@/db/client";
import { getPause, getSetting } from "@/db/queries/settings";
import { monthlySpendUsd } from "@/db/queries/ai";
import { env } from "@/lib/env";
import { money, usdBrl } from "@/lib/fx";
import { togglePauseAction, toggleSendAction } from "../actions";
import { Badge, Button } from "./ui";

export const dynamic = "force-dynamic";

/** Always-visible health line: running or paused, real sending, the Chrome, and the month's AI cost in both currencies. */
export async function StatusStrip() {
  const db = getDb();
  const e = env();
  const pause = getPause(db);
  const sendSwitch = getSetting<boolean>(db, "browser.sendEnabled", false);
  const browserPause = getSetting<{ paused: boolean; reason?: string }>(db, "browser.pause", { paused: false });
  const fx = await usdBrl(db, { fixed: e.USD_BRL_RATE });
  const spent = money(monthlySpendUsd(db), fx);
  const budget = money(e.OPENROUTER_MONTHLY_BUDGET_USD, fx);
  const nearBudget = monthlySpendUsd(db) >= e.OPENROUTER_MONTHLY_BUDGET_USD * 0.8;
  const realSend = e.BROWSER_SEND_ENABLED && sendSwitch;
  return (
    <div className="border-t border-[var(--line)] bg-slate-50">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 px-4 py-2 text-sm">
        {pause.paused ? <Badge tone="bad">● Pausado{pause.reason ? `: ${pause.reason}` : ""}</Badge> : <Badge tone="ok">● Funcionando</Badge>}
        {realSend ? <Badge tone="neutral">Mensagens saem de verdade</Badge> : <Badge tone="accent">Simulação: nada sai de verdade</Badge>}
        {browserPause.paused ? <Badge tone="warn">Chrome em pausa{browserPause.reason ? `: ${browserPause.reason}` : ""}</Badge> : null}
        <Badge tone={nearBudget ? "warn" : "neutral"}>
          IA no mês: {spent.brl} ({spent.usd}) de {budget.brl}
        </Badge>
        <div className="ml-auto flex items-center gap-2">
          <form action={toggleSendAction}>
            <Button title={e.BROWSER_SEND_ENABLED ? "Liga e desliga o envio real" : "Para ligar, defina BROWSER_SEND_ENABLED=true no .env e reinicie"}>
              {sendSwitch ? "Só simular" : "Ligar envio real"}
            </Button>
          </form>
          <form action={togglePauseAction}>
            <Button tone={pause.paused ? "accent" : "bad"} title="Para tudo na hora: comentários, mensagens e respostas">
              {pause.paused ? "Retomar" : "Pausar tudo"}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
