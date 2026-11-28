import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TEST_CONFIG } from "./helpers";
import { findTutorials, parseTutorials, refreshTutorials } from "@/features/conversations/tutorials";
import { decidePrompt } from "@/integrations/openrouter/prompts";
import type { BusinessConfig } from "@/lib/config";
import type { Message } from "@/db/schema";

const tutorial = (id: string, title: string, where: string, body: string) =>
  `<details class="srt-t" id="sr-pt-t-${id}">
<summary><span class="srt-n">${id}</span><span class="srt-tit">${title}</span><span class="srt-seta" aria-hidden="true"></span></summary>
<div class="srt-corpo">
<p class="srt-onde"><b>Onde fica</b>${where}</p>
<ul><li>${body}</li></ul>
<p class="srt-pe"><button type="button" class="srt-copiar" data-id="${id}">Copiar o link deste tutorial</button></p>
</div>
</details>`;

const filler = Array.from({ length: 10 }, (_, i) => tutorial(`9.${i + 1}`, `Assunto ${i + 1} da biblioteca`, "Biblioteca", `Pastas e organização número ${i + 1}.`)).join("\n");
const PAGE = `<html><body>
${tutorial("2.9", "Espelhar o texto ou espelhar o vídeo", "Câmera › engrenagem; Ajustes › Gravação", "Para o vidro de teleprompter, ligue <strong>Espelhar texto</strong> na engrenagem.")}
${tutorial("5.5", "Fundo desfocado ou trocado, sem tela verde", "Estúdio › \"Fundo trocado\"", "Desfoque a sala ou ponha uma imagem atrás de você.")}
${tutorial("16.5", "Cancelar a assinatura", "Tela Assinatura", "No app: Assinatura › Gerenciar assinatura. Apagar o app não cancela.")}
${filler}
<section id="sr-pt-respostas" class="srt-secao-respostas"><div class="srt-respostas">
<div class="srt-r"><h3>“O texto está ao contrário”</h3><p>"Espelhar texto" está ligado: desligue na engrenagem.</p><p class="srt-ver">Ver <a href="#2.9" data-ir="2.9">2.9 Espelhar</a></p></div>
</div></section>
<details class="srt-t" id="sr-en-t-2.9"><summary><span class="srt-tit">Mirror the text</span></summary><div class="srt-corpo"></div></details>
</body></html>`;

const msg = (direction: "inbound" | "outbound", text: string) => ({ direction, text }) as unknown as Message;

describe("the tutorials page in the AI's cache", () => {
  it("reads each Portuguese tutorial with the link that opens exactly it", () => {
    const cache = parseTutorials(PAGE, "https://scriptroom.online/tutorials?lang=pt");
    expect(cache.tutorials).toHaveLength(13);
    const mirror = cache.tutorials.find((t) => t.id === "2.9")!;
    expect(mirror).toMatchObject({ title: "Espelhar o texto ou espelhar o vídeo", where: "Câmera › engrenagem; Ajustes › Gravação", url: "https://scriptroom.online/tutorials#2.9" });
    expect(mirror.text).toContain("Espelhar texto");
    expect(mirror.text).not.toContain("Copiar o link");
    expect(cache.faqs).toEqual([{ question: "O texto está ao contrário", answer: '"Espelhar texto" está ligado: desligue na engrenagem.', refs: ["2.9"] }]);
  });

  it("finds the tutorial in the words people use, and nothing for small talk", () => {
    const cache = parseTutorials(PAGE, "https://scriptroom.online/tutorials");
    expect(findTutorials(cache, "como faço pra espelhar o texto pro vidro?")[0]!.tutorial.id).toBe("2.9");
    expect(findTutorials(cache, "quero trocar o fundo, sem tela verde")[0]!.tutorial.id).toBe("5.5");
    expect(findTutorials(cache, "como cancelo a assinatura?")[0]!.tutorial.id).toBe("16.5");
    expect(findTutorials(cache, "valeu, depois te falo")).toEqual([]);
  });

  it("the conversation prompt carries the matching tutorial and its exact link, only when it matches", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tut-"));
    const file = path.join(dir, "tutorials.json");
    fs.writeFileSync(file, JSON.stringify(parseTutorials(PAGE, "https://scriptroom.online/tutorials")));
    const config: BusinessConfig = { ...TEST_CONFIG, tutorials: { url: "https://scriptroom.online/tutorials", cacheFile: file, lang: "pt" } };
    const lead = { username: "x", fullName: null, roleGuess: "unknown" } as never;
    const asked = decidePrompt(lead, [msg("outbound", "Depois me conta?"), msg("inbound", "Como cancelo a assinatura?")], "asked_info", "ongoing", config);
    expect(asked.system).toContain("TUTORIAIS QUE BATEM COM O QUE A PESSOA ESCREVEU");
    expect(asked.system).toContain("https://scriptroom.online/tutorials#16.5");
    const chat = decidePrompt(lead, [msg("outbound", "Você grava vídeo?"), msg("inbound", "Sou pastor em Recife, muito prazer")], "interested", "ongoing", config);
    expect(chat.system).not.toContain("TUTORIAIS QUE BATEM COM O QUE A PESSOA ESCREVEU");
  });

  it("the daily refresh writes the cache, and never replaces it with a broken page", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tut-"));
    const file = path.join(dir, "data", "tutorials.json");
    const ok = (async () => new Response(PAGE, { status: 200 })) as typeof fetch;
    expect(await refreshTutorials("https://scriptroom.online/tutorials", file, ok)).toEqual({ tutorials: 13, faqs: 1 });
    const before = fs.readFileSync(file, "utf8");
    const broken = (async () => new Response("<html>em manutenção</html>", { status: 200 })) as typeof fetch;
    await expect(refreshTutorials("https://scriptroom.online/tutorials", file, broken)).rejects.toThrow(/cache kept/);
    expect(fs.readFileSync(file, "utf8")).toBe(before);
  });
});
