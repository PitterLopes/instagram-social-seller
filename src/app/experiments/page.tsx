import { getDb } from "@/db/client";
import { ensureOpeningExperiment, listExperiments, listVariants, variantStats } from "@/features/experiments/queries";
import { businessLanguage } from "@/integrations/openrouter/prompts";
import { business } from "@/lib/config";
import { env } from "@/lib/env";
import { formatsFor, type Locale } from "@/lib/i18n";
import { experimentStatusAction } from "../actions";
import { getLocale } from "../_components/locale";
import { Badge, Button, Card, PageHeader } from "../_components/ui";

export const dynamic = "force-dynamic";

const TEXT = {
  pt: {
    title: "Experimentos",
    subtitle: "Uma variável por vez, com grupo de controle. O sistema só move peso quando toda variante tem amostra mínima e a líder vence o controle por 5 pontos de taxa de resposta; nunca declara vencedor sozinho.",
    status: { running: "Rodando", paused: "Pausado", concluded: "Concluído" } as Record<string, string>,
    variable: "variável",
    pause: "Pausar",
    resume: "Retomar",
    info: (sample: string, share: string, created: string) => `Amostra mínima por variante: ${sample} envios · fatia de exploração: ${share} · criado em ${created}`,
    cols: { variant: "Variante", config: "Configuração", weight: "Peso", sent: "Enviadas", replied: "Responderam", rate: "Taxa", interested: "Interessados" },
    control: "controle",
  },
  en: {
    title: "Experiments",
    subtitle: "One variable at a time, with a control group. The system only shifts weight when every variant has the minimum sample and the leader beats the control by 5 points of reply rate; it never declares a winner on its own.",
    status: { running: "Running", paused: "Paused", concluded: "Concluded" } as Record<string, string>,
    variable: "variable",
    pause: "Pause",
    resume: "Resume",
    info: (sample: string, share: string, created: string) => `Minimum sample per variant: ${sample} sends · exploration share: ${share} · created ${created}`,
    cols: { variant: "Variant", config: "Settings", weight: "Weight", sent: "Sent", replied: "Replied", rate: "Rate", interested: "Interested" },
    control: "control",
  },
  es: {
    title: "Experimentos",
    subtitle: "Una variable a la vez, con grupo de control. El sistema solo mueve el peso cuando cada variante tiene la muestra mínima y la líder le gana al control por 5 puntos de tasa de respuesta; nunca declara un ganador por su cuenta.",
    status: { running: "Corriendo", paused: "En pausa", concluded: "Terminado" } as Record<string, string>,
    variable: "variable",
    pause: "Pausar",
    resume: "Reanudar",
    info: (sample: string, share: string, created: string) => `Muestra mínima por variante: ${sample} envíos · porción de exploración: ${share} · creado el ${created}`,
    cols: { variant: "Variante", config: "Configuración", weight: "Peso", sent: "Enviados", replied: "Respondieron", rate: "Tasa", interested: "Interesados" },
    control: "control",
  },
} satisfies Record<Locale, unknown>;

export default async function ExperimentsPage() {
  const locale = await getLocale();
  const t = TEXT[locale];
  const f = formatsFor(locale, env().OPERATING_TIMEZONE);
  const db = getDb();
  const language = businessLanguage(business());
  ensureOpeningExperiment(db, "customers", "warm", language);
  ensureOpeningExperiment(db, "customers", "cold", language);
  const experiments = listExperiments(db);
  return (
    <>
      <PageHeader title={t.title} subtitle={t.subtitle} />
      <div className="space-y-4">
        {experiments.map((exp) => {
          const variants = listVariants(db, exp.id);
          const stats = variantStats(db, exp.id);
          return (
            <Card
              key={exp.id}
              title={`${exp.name} · ${t.variable}: ${exp.variable}`}
              action={
                <div className="flex items-center gap-2">
                  <Badge tone={exp.status === "running" ? "ok" : "neutral"}>{t.status[exp.status] ?? exp.status}</Badge>
                  <form action={experimentStatusAction} className="flex gap-1">
                    <input type="hidden" name="id" value={exp.id} />
                    {exp.status === "running" ? (
                      <Button name="status" value="paused">
                        {t.pause}
                      </Button>
                    ) : (
                      <Button name="status" value="running">
                        {t.resume}
                      </Button>
                    )}
                  </form>
                </div>
              }
            >
              <p className="mb-3 text-xs text-[var(--muted)]">{t.info(f.int(exp.minSampleSize), f.percent(exp.explorationShare), f.dateTime(exp.createdAt))}</p>
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-[var(--muted)]">
                  <tr>
                    <th className="py-1 pr-3">{t.cols.variant}</th>
                    <th className="py-1 pr-3">{t.cols.config}</th>
                    <th className="py-1 pr-3">{t.cols.weight}</th>
                    <th className="py-1 pr-3">{t.cols.sent}</th>
                    <th className="py-1 pr-3">{t.cols.replied}</th>
                    <th className="py-1 pr-3">{t.cols.rate}</th>
                    <th className="py-1 pr-3">{t.cols.interested}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {variants.map((v) => {
                    const s = stats.find((x) => x.variantId === v.id);
                    const sent = s?.sent ?? 0;
                    return (
                      <tr key={v.id}>
                        <td className="py-2 pr-3 font-medium">
                          {v.name} {v.isControl ? <Badge>{t.control}</Badge> : null}
                        </td>
                        <td className="py-2 pr-3 text-xs text-[var(--muted)]">{v.config}</td>
                        <td className="py-2 pr-3 tabular-nums">{v.weight}</td>
                        <td className="py-2 pr-3 tabular-nums">{f.int(sent)}</td>
                        <td className="py-2 pr-3 tabular-nums">{f.int(s?.replied ?? 0)}</td>
                        <td className="py-2 pr-3 tabular-nums">{sent ? f.percent((s?.replied ?? 0) / sent) : "—"}</td>
                        <td className="py-2 pr-3 tabular-nums">{f.int(s?.interested ?? 0)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          );
        })}
      </div>
    </>
  );
}
