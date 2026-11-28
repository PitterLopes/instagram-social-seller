import { getDb } from "@/db/client";
import { getLimitsOverride, getPause, getSetting, getWarmupStart } from "@/db/queries/settings";
import { env, aiConfigured, instagramApiConfigured } from "@/lib/env";
import { business } from "@/lib/config";
import { formatsFor, type Locale } from "@/lib/i18n";
import { saveLimitsAction, toggleDiscoveryAction } from "../actions";
import { getLocale } from "../_components/locale";
import { Badge, Button, Card, PageHeader } from "../_components/ui";

export const dynamic = "force-dynamic";

const TEXT = {
  pt: {
    title: "Ajustes",
    subtitle: "Os limites do .env são o teto. Aqui você só aperta; para afrouxar, mude o .env e reinicie.",
    limits: "Limites de operação",
    perDay: (n: number) => `Mensagens por dia (teto ${n})`,
    minGap: (n: number) => `Intervalo mínimo em segundos (piso ${n})`,
    maxGap: "Intervalo máximo em segundos",
    hours: "Horário de operação",
    warmup: (tz: string, start: number, step: number) => `Fuso: ${tz}. Aquecimento: ${start} por dia na primeira semana, +${step} por semana`,
    since: (when: string) => `, contado desde ${when}`,
    notStarted: " (começa na primeira mensagem real)",
    save: "Salvar limites",
    integrations: "Estado das integrações",
    ai: "IA (OpenRouter)",
    noKey: "sem chave",
    chrome: "Chrome dedicado (comentários, boas-vindas)",
    realSend: "Envio real pelo Chrome",
    realOn: "liberado no .env (ligue na faixa de status)",
    realOff: "bloqueado no .env: tudo é simulação",
    meta: "API oficial da Meta",
    metaOn: (v: string) => `configurada · ${v}`,
    metaOff: "não configurada: as respostas ficam para você",
    discovery: "Descoberta automática de perfis",
    on: "ligada",
    off: "desligada",
    turnOff: "Desligar",
    turnOn: "Ligar",
    pause: "Pausa geral",
    paused: (reason: string) => `pausado: ${reason}`,
    running: "rodando",
    business: "Negócio (config/business.json)",
    company: "Empresa",
    writer: "Quem escreve",
    link: "Link de destino",
    segments: "Segmentos",
    allowed: (n: number) => `Afirmações permitidas (${n})`,
    blocked: (n: number) => `Bloqueadas (${n})`,
    edit: "Para mudar, edite o arquivo e reinicie o worker. O painel não escreve nele de propósito: é a única fonte dos dados reais.",
  },
  en: {
    title: "Settings",
    subtitle: "The .env limits are the ceiling. Here you can only tighten them; to loosen them, change the .env and restart.",
    limits: "Operating limits",
    perDay: (n: number) => `Messages per day (ceiling ${n})`,
    minGap: (n: number) => `Minimum gap in seconds (floor ${n})`,
    maxGap: "Maximum gap in seconds",
    hours: "Operating hours",
    warmup: (tz: string, start: number, step: number) => `Time zone: ${tz}. Warm-up: ${start} per day in the first week, +${step} per week`,
    since: (when: string) => `, counted since ${when}`,
    notStarted: " (starts with the first real message)",
    save: "Save limits",
    integrations: "Integrations",
    ai: "AI (OpenRouter)",
    noKey: "no key",
    chrome: "Dedicated Chrome (comments, welcomes)",
    realSend: "Real sending through Chrome",
    realOn: "allowed in .env (turn it on in the status bar)",
    realOff: "blocked in .env: everything is a simulation",
    meta: "Meta official API",
    metaOn: (v: string) => `set up · ${v}`,
    metaOff: "not set up: replies are left to you",
    discovery: "Automatic profile discovery",
    on: "on",
    off: "off",
    turnOff: "Turn off",
    turnOn: "Turn on",
    pause: "Global pause",
    paused: (reason: string) => `paused: ${reason}`,
    running: "running",
    business: "Business (config/business.json)",
    company: "Company",
    writer: "Who writes",
    link: "Destination link",
    segments: "Segments",
    allowed: (n: number) => `Allowed claims (${n})`,
    blocked: (n: number) => `Blocked (${n})`,
    edit: "To change this, edit the file and restart the worker. The panel never writes to it on purpose: it is the only source of the real data.",
  },
  es: {
    title: "Ajustes",
    subtitle: "Los límites del .env son el tope. Aquí solo puedes ajustarlos a la baja; para subirlos, cambia el .env y reinicia.",
    limits: "Límites de operación",
    perDay: (n: number) => `Mensajes por día (tope ${n})`,
    minGap: (n: number) => `Intervalo mínimo en segundos (piso ${n})`,
    maxGap: "Intervalo máximo en segundos",
    hours: "Horario de operación",
    warmup: (tz: string, start: number, step: number) => `Zona horaria: ${tz}. Calentamiento: ${start} por día la primera semana, +${step} por semana`,
    since: (when: string) => `, contado desde ${when}`,
    notStarted: " (empieza con el primer mensaje real)",
    save: "Guardar límites",
    integrations: "Estado de las integraciones",
    ai: "IA (OpenRouter)",
    noKey: "sin clave",
    chrome: "Chrome dedicado (comentarios, bienvenidas)",
    realSend: "Envío real por Chrome",
    realOn: "habilitado en el .env (enciéndelo en la barra de estado)",
    realOff: "bloqueado en el .env: todo es simulación",
    meta: "API oficial de Meta",
    metaOn: (v: string) => `configurada · ${v}`,
    metaOff: "sin configurar: las respuestas quedan para ti",
    discovery: "Búsqueda automática de perfiles",
    on: "encendida",
    off: "apagada",
    turnOff: "Apagar",
    turnOn: "Encender",
    pause: "Pausa general",
    paused: (reason: string) => `en pausa: ${reason}`,
    running: "funcionando",
    business: "Negocio (config/business.json)",
    company: "Empresa",
    writer: "Quién escribe",
    link: "Link de destino",
    segments: "Segmentos",
    allowed: (n: number) => `Afirmaciones permitidas (${n})`,
    blocked: (n: number) => `Bloqueadas (${n})`,
    edit: "Para cambiarlo, edita el archivo y reinicia el worker. El panel no escribe en él a propósito: es la única fuente de los datos reales.",
  },
} satisfies Record<Locale, unknown>;

export default async function SettingsPage() {
  const locale = await getLocale();
  const t = TEXT[locale];
  const db = getDb();
  const e = env();
  const f = formatsFor(locale, e.OPERATING_TIMEZONE);
  const config = business();
  const override = getLimitsOverride(db);
  const pause = getPause(db);
  const discovery = getSetting<boolean>(db, "discovery.enabled", true);
  const warmup = getWarmupStart(db);
  return (
    <>
      <PageHeader title={t.title} subtitle={t.subtitle} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t.limits}>
          <form action={saveLimitsAction} className="space-y-3 text-sm">
            <Field label={t.perDay(e.MAX_DMS_PER_DAY)} name="maxDmsPerDay" defaultValue={override.maxDmsPerDay ?? e.MAX_DMS_PER_DAY} type="number" />
            <Field label={t.minGap(e.MIN_SECONDS_BETWEEN_DMS)} name="minSecondsBetweenDms" defaultValue={override.minSecondsBetweenDms ?? e.MIN_SECONDS_BETWEEN_DMS} type="number" />
            <Field label={t.maxGap} name="maxSecondsBetweenDms" defaultValue={override.maxSecondsBetweenDms ?? e.MAX_SECONDS_BETWEEN_DMS} type="number" />
            <Field label={t.hours} name="operatingHours" defaultValue={override.operatingHours ?? e.OPERATING_HOURS} type="text" />
            <p className="text-xs text-[var(--muted)]">
              {t.warmup(e.OPERATING_TIMEZONE, e.WARMUP_START_PER_DAY, e.WARMUP_STEP_PER_WEEK)}
              {warmup ? t.since(f.dateTime(warmup)) : t.notStarted}.
            </p>
            <Button tone="accent">{t.save}</Button>
          </form>
        </Card>

        <Card title={t.integrations}>
          <ul className="space-y-2 text-sm">
            <li className="flex items-center justify-between">
              <span>{t.ai}</span>
              <Badge tone={aiConfigured(e) ? "ok" : "bad"}>{aiConfigured(e) ? `${e.OPENROUTER_MODEL} · ${e.OPENROUTER_MODEL_FAST}` : t.noKey}</Badge>
            </li>
            <li className="flex items-center justify-between">
              <span>{t.chrome}</span>
              <Badge tone="neutral">{e.CHROME_CDP_URL}</Badge>
            </li>
            <li className="flex items-center justify-between">
              <span>{t.realSend}</span>
              <Badge tone={e.BROWSER_SEND_ENABLED ? "warn" : "accent"}>{e.BROWSER_SEND_ENABLED ? t.realOn : t.realOff}</Badge>
            </li>
            <li className="flex items-center justify-between">
              <span>{t.meta}</span>
              <Badge tone={instagramApiConfigured(e) ? "ok" : "warn"}>{instagramApiConfigured(e) ? t.metaOn(e.META_GRAPH_VERSION) : t.metaOff}</Badge>
            </li>
            <li className="flex items-center justify-between">
              <span>{t.discovery}</span>
              <form action={toggleDiscoveryAction} className="flex items-center gap-2">
                <Badge tone={discovery ? "ok" : "neutral"}>{discovery ? t.on : t.off}</Badge>
                <Button>{discovery ? t.turnOff : t.turnOn}</Button>
              </form>
            </li>
            <li className="flex items-center justify-between">
              <span>{t.pause}</span>
              <Badge tone={pause.paused ? "bad" : "ok"}>{pause.paused ? t.paused(pause.reason ?? "") : t.running}</Badge>
            </li>
          </ul>
        </Card>

        <Card title={t.business} className="lg:col-span-2">
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-[var(--muted)]">{t.company}</dt>
              <dd>
                {config.company.name} · {config.company.website} · {config.company.instagramHandle}
              </dd>
            </div>
            <div>
              <dt className="text-[var(--muted)]">{t.writer}</dt>
              <dd>
                {config.owner.name}, {config.owner.role}
              </dd>
            </div>
            <div>
              <dt className="text-[var(--muted)]">{t.link}</dt>
              <dd>{config.links.appStore ?? config.company.website}</dd>
            </div>
            <div>
              <dt className="text-[var(--muted)]">{t.segments}</dt>
              <dd>{config.icp.segments.join(" · ")}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-[var(--muted)]">{t.allowed(config.claims.verified.length)}</dt>
              <dd>
                <ul className="list-disc pl-5">
                  {config.claims.verified.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-[var(--muted)]">{t.blocked(config.claims.unverified.length)}</dt>
              <dd>
                <ul className="list-disc pl-5 text-[var(--muted)]">
                  {config.claims.unverified.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </dd>
            </div>
          </dl>
          <p className="mt-3 text-xs text-[var(--muted)]">{t.edit}</p>
        </Card>
      </div>
    </>
  );
}

function Field({ label, name, defaultValue, type }: { label: string; name: string; defaultValue: string | number; type: "number" | "text" }) {
  return (
    <label className="block">
      <span className="text-[var(--muted)]">{label}</span>
      <input name={name} type={type} defaultValue={defaultValue} className="mt-1 w-full rounded-lg border border-[var(--line)] px-3 py-1.5" />
    </label>
  );
}
