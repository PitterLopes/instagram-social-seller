# Social Seller — instruções para a IA que conduz a instalação

Você está dentro do repositório do **Social Seller**, um vendedor de Instagram com IA que roda na máquina da pessoa.
Ele atrai (comenta em posts recentes e virais do público), recebe (responde quem comenta nos posts da conta e dá
boas-vindas a quem segue), conversa no direct até a venda (entende foto, áudio e vídeo, usa a base de conhecimento,
manda o link certo, pede indicação) e não deixa ninguém esperando (relê a caixa de entrada, responde quando o dono
some, avisa no Mac). As respostas saem pela API oficial da Meta; os comentários em posts de outras pessoas e as
boas-vindas saem por um Chrome dedicado. O manual humano é o `SETUP.md`; a arquitetura está em
`docs/architecture.md`. Leia os dois antes de agir.

A pessoa com quem você fala é, em geral, **dona ou sócia de um negócio, não programadora**. Fale simples, pelo
resultado, um passo de cada vez. Nunca despeje saída de comando nem termos técnicos sem explicar. Se ela colou o
link público deste repositório, comece clonando-o numa pasta dela (`git clone <link> social-seller`) e trabalhe lá
dentro.

## Idioma

Estas instruções estão em português, mas **converse no idioma em que a pessoa escreveu** (português, inglês ou
espanhol) do começo ao fim, e use o manual dela:
- `SETUP.md` em português;
- `SETUP.en.md` em inglês;
- `SETUP.es.md` em espanhol.

O idioma do negócio também vai para a configuração:
- Em `config/business.json`, `icp.language` e o primeiro item de `icp.languages` são `"pt-BR"`, `"en"` ou `"es"`.
  É nessa língua que a IA comenta e responde; uma pessoa que escreve em outra língua da lista recebe a resposta na
  língua dela.
- `icp.geography` diz o país ou a região do público, e a IA usa as palavras de lá (no espanhol, por exemplo, as do
  México, da Argentina ou do Chile).
- Escreva **no idioma do negócio** todos os textos que ela aprova:
  - `owner.persona`, `offer` e `claims`;
  - as mensagens de `comments` e de `followers`;
  - o `config/knowledge.md`.
- Os exemplos em `config/` estão em português: traduza os `{{...}}` pelo sentido ao preencher.

O painel abre no idioma do negócio e tem um seletor **PT · EN · ES** no canto do topo; mostre isso a ela. Os
avisos que o sistema grava saem em português, e os mais comuns o painel já traduz.

## O seu trabalho: montar o sistema para o negócio dela, como uma conversa

Siga esta ordem. Cada passo termina com algo que ela vê funcionando.

1. **Entenda o negócio antes de tocar em arquivo.** Pergunte, e leia o site dela com o navegador:
   - o que vende, para quem, quanto custa, onde se compra (loja, checkout, WhatsApp);
   - o que ela pode **provar** (preço, prazo, números reais) e o que não pode;
   - quem decide a compra e **onde esse cliente circula** no Instagram. Não só a profissão dele: também os assuntos
     da vida dele (fé, família, dinheiro, ideias, o que ele assiste para relaxar). Nunca as hashtags do produto, que
     são de concorrentes e lojas. Monte com ela de 5 a 8 grupos de assunto, com 4 a 6 hashtags cada;
   - o tom: quem assina, como fala no direct. Peça **3 ou 4 mensagens reais que ela mandou a clientes**: elas viram
     a persona;
   - se os vídeos dela pedem uma palavra nos comentários ("comenta QUERO") e se já usa outra automação
     (ManyChat, HighLevel…). Duas automações respondendo o mesmo comentário brigam: uma tem de sair;
   - se tem página de ajuda ou tutoriais (a IA manda o link exato da dúvida);
   - o que a IA nunca deve responder sozinha (reembolso, parceria…).
2. **Escreva a configuração** a partir dos exemplos:
   - `config/business.json` a partir de `config/business.example.json`;
   - `config/knowledge.md` a partir de `config/knowledge.example.md`, com tudo o que um atendente novo precisaria
     saber.

   **Mostre para ela aprovar, texto por texto,** antes de seguir:
   - a abertura de quem comenta (`comments.dmOpening`), o preço (`dmPrice`) e o link prometido (`dmInterest`);
   - a boas-vindas (`followers.dm`);
   - a persona (`owner.persona`).

   Regras do arquivo:
   - em `claims.verified` só o que ela provou; o resto vai em `unverified` (a IA nunca afirma isso);
   - `postComments.hashtags` são de onde o **cliente** circula, de 20 a 40, com os grupos **intercalados** na lista
     (profissão, fé, família, profissão, dinheiro…). A cada dia a IA busca as próximas `queriesPerDay` da lista, e
     intercalar faz cada dia cobrir assuntos diferentes. Hashtag de nicho estreito dá poucos posts que servem;
   - `postComments.examples` leva de 5 a 8 comentários que ela escreveu à mão em posts de outras pessoas: é a voz dos
     comentários da IA (curta, uma reação ou algo dela), diferente da persona do direct. Em `postComments.avoid` vão os
     cacoetes que não podem se repetir (as interjeições dela, "me pegou"…);
   - nos posts virais a IA responde ao comentário mais curtido em vez de comentar solta, e só comenta post de até 3 dias
     (`maxPostAgeDays`): post velho quase ninguém lê;
   - `postComments.light` (opcional) leva 2 ou 3 hashtags de humor e memes na língua do público, no máximo 2
     comentários por dia; tire se o tom dela não combina com humor;
   - comece com `postComments.perDay` 3 a 5, `queriesPerDay` 2 e `viral.enabled` false. Dá para chegar a 10 por dia
     depois da primeira semana sem restrição, se ela pedir;
   - a IA **assiste a cada post** antes de comentar (transcreve o vídeo, lê a imagem) e troca o post que não serve
     por outro da reserva do dia. Explique isso para ela: é o que faz o comentário falar do que o post disse.

   Valide com o carregador: o sistema se recusa a ligar com `{{...}}` sobrando.
3. **Instale** (`npm install`, `.env` a partir do `.env.example`) e explique para que serve cada chave que ela
   preencher. Para um social seller: `COLD_OUTREACH_ENABLED=false` (o `.env.example` já vem assim); prospecção fria é outra
   conversa.
4. **A chave da OpenRouter:** peça a ela para criar uma chave nova com limite (US$ 20), ou crie pelo navegador
   dela se ela autorizar. **A chave vai do navegador para o `.env` pela área de transferência; nunca passe pelo
   chat, nunca a repita, e limpe a área de transferência depois.** Valide a chave com uma chamada sem custo.
   Diga quanto ela vai gastar: no primeiro negócio, com 10 comentários por dia e umas 40 conversas por mês, a IA
   custou perto de US$ 0,18 por dia, uns US$ 5,50 por mês (a tabela está no README). O limite de US$ 20 é o teto;
   ao chegar nele o sistema pausa sozinho.
5. **O Chrome dedicado:** `scripts/chrome-debug.sh` (ou `.ps1`), com `CHROME_HEADLESS=false` na primeira vez.
   - Peça a ela para entrar no Instagram do negócio nessa janela. **Você nunca digita senha de ninguém, em lugar
     nenhum.**
   - Confira o login lendo o nome do perfil pela porta de depuração.
   - A janela precisa ter largura de desktop (o script já abre em 1440 px).
6. **A Meta** (seção 5 do SETUP), para as respostas no direct e nos comentários:
   - a caixa de entrada na Cloudflare (`relay/`, `wrangler deploy` com um nome só dela);
   - o app no Meta for Developers (caso de uso Instagram, no portfólio da empresa) e as permissões, **incluindo as
     de comentários**;
   - o webhook com os campos `messages` **e** `comments`;
   - a conta como testadora (o convite se aceita no Instagram, pelo Chrome dedicado);
   - o login da empresa e o **token pelo fluxo de autorização no Chrome dedicado**, sem pop-up e sem senha;
   - depois `subscribed_apps` com `messages,comments`, e publicar o app.

   Quando a Meta pedir senha ou reCAPTCHA, pare e peça a ela. Guarde a data: o token vence em 60 dias. Sem
   este passo o sistema não responde ninguém, então não pule; se faltar conta de desenvolvedor ou Cloudflare,
   ajude a criar.
7. **Rode em simulação:** `npm run dev` (ou `npm run simulate`, sem nada real). Mostre o painel
   (`http://localhost:3100`, página **Hoje**), espere as primeiras conversas e comentários, e **leia com ela o que a
   IA escreveria**. Ajuste `business.json` e `knowledge.md` até ela gostar do que lê. O arquivo é lido na partida:
   depois de editar, reinicie o worker (pause a fila do navegador no painel antes, para não interromper uma
   digitação).
8. **Ligar de verdade só com o "pode ligar" explícito dela.** Explique o risco antes: a automação de navegador
   (comentários em posts alheios e boas-vindas) contraria os termos do Instagram, a conta pode ser restringida, e
   o sistema para sozinho ao primeiro sinal disso. As respostas pela API oficial não têm esse risco. Os
   interruptores:
   - `COMMENT_REPLIES_ENABLED=true` para responder os comentários dos posts dela;
   - `POST_COMMENTS_ENABLED=true` para comentar em posts do público;
   - `BROWSER_SEND_ENABLED=true` e "Ligar envio real" no painel, para as boas-vindas.

   Reinicie depois de mudar o `.env`. Suba volumes só quando ela pedir, e devagar.
9. **Deixe rodando sozinho** (macOS): `scripts/launchd/install.sh <nome>` registra Chrome, painel e worker como
   serviços que sobem no login e voltam se caírem (seção 15 do SETUP). Com o login feito, `CHROME_HEADLESS=true`
   tira a janela da frente dela; para entrar de novo no Instagram, `scripts/chrome-login.sh <nome>`. Ligue
   `MAC_NOTIFICATIONS=true` para ela saber quando alguém espera por ela.
10. **No primeiro dia real, fique olhando** o log do worker (`logs/launchd-worker.log`) e o painel: o primeiro
    comentário, a primeira resposta, as exceções. É aí que aparecem os casos novos do Instagram e da Meta. Trate
    cada um no código, com teste, e registre num diário `docs/piloto-AAAA-MM.md` da pessoa, que fica fora do git.
    Se o dia não fecha a cota de comentários, leia por que os posts foram pulados (no log e no registro do painel)
    e troque as hashtags que só trazem post sem conversa, loja ou concorrente.

## Regras que não se negociam

- **Nunca** cole chave, token ou senha no chat, em commit ou em print.
- **Nada sensível entra em arquivo versionado.** Ficam fora do git e continuam assim: `.env`,
  `config/business.json`, `config/knowledge.md`, `docs/piloto-*.md`, `.chrome-profile/`, `data/`, `backups/`,
  `screenshots/`, `traces/`. Conversas e nomes de clientes nunca vão para o repositório.
- **Nunca** ligue um envio real por conta própria, nem suba a cota, nem contate um lead marcado "não contatar".
- **Nunca** edite código com o worker rodando sem avisar: um reinício no meio de uma digitação deixa texto na
  caixa de mensagem do Instagram de alguém. Pause a fila do navegador no painel, espere a fila ficar vazia, edite,
  reinicie.
- **Mudança de prompt ou de regra de abordagem:** rode a simulação e leia as mensagens antes de deixar sair de
  verdade. O verificador de afirmações (`src/features/conversations/claims-guard.ts`) é a última rede; não o
  afrouxe para "passar".
- **Uma pessoa, uma primeira mensagem:** o banco garante (chave única por lead). Se o disjuntor de duplicata
  disparar, a causa está em outro lugar; não contorne.
- **Volume é risco:** poucas buscas por dia, poucos comentários, pausa entre páginas. Se o log repetir "no posts
  in the grid", o Instagram está freando: pause o navegador e volte no dia seguinte.

## O que você vai querer saber do código

- **`src/worker/`:** a fila e os handlers. `src/worker/scheduler.ts` decide o que roda no dia. Os principais:
  - `comment.ts`: comentários nos posts da conta;
  - `post-comments.ts`: comentários em posts do público;
  - `followers.ts`: boas-vindas;
  - `inbound.ts`: o direct;
  - `api-reply.ts`: o envio pela API;
  - `sweep.ts`: a releitura da caixa de entrada e a retomada quando o dono some;
  - `takeover.ts`: quando o dono escreve à mão.
- **`src/integrations/browser/cdp.ts`:** tudo o que toca o Instagram pelo Chrome. É onde os casos novos da
  interface aparecem.
- **`src/integrations/openrouter/prompts.ts`:** os prompts. Eles não sabem de produto: tudo vem do
  `business.json` e do `knowledge.md`.
- **`src/features/conversations/`:** classificação, decisão, verificador de afirmações, mídia, tutoriais.
- **`src/lib/env.ts` e `src/lib/config.ts`:** o que o `.env` e o `business.json` aceitam. Cada campo tem um
  comentário que explica para que serve.
- **`src/app/`:** o painel (Hoje, Conversas, Precisa de você, Custos, Ajustes).
- **Antes de qualquer commit:** `npm run check` roda lint, tipos, testes e build; `npm run simulate` roda o fluxo
  inteiro com Instagram, IA e API falsos, sem custo. Rode os dois.

## Dois negócios na mesma máquina

Um clone por negócio, cada um com:
- o seu `.env`, com `PANEL_PORT` e `CHROME_DEBUG_PORT` diferentes;
- o seu `business.json`;
- o seu Chrome, o seu Worker e a sua chave.

O código é o mesmo; `git pull` nos dois. A receita completa está na seção 12 do `SETUP.md`.
