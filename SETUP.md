**Português** · [English](./SETUP.en.md) · [Español](./SETUP.es.md)

# Social Seller — manual do operador

Este sistema é o vendedor de Instagram do seu negócio, com IA. Ele **atrai** (comenta em posts recentes e virais do
seu público), **recebe** (responde quem comenta nos seus posts, em público e no direct, e dá boas-vindas a quem
começa a seguir), **conversa** no direct até a venda (pela **API oficial da Meta**), e **não deixa ninguém
esperando** (relê a caixa de entrada, responde quando você some, avisa você no Mac). Ele roda só na sua máquina.
Nada sobe para servidor nenhum além da OpenRouter (a IA), da Meta (a API) e da sua caixa de entrada na Cloudflare
(os webhooks). O que é do seu negócio mora em `config/business.json` e `config/knowledge.md`; o resto do código não
sabe de produto nenhum.

**Antes de começar, o aviso honesto:** as respostas no direct e nos comentários usam a API oficial e seguem as
regras da Meta. Já comentar em posts de outras pessoas e mandar boas-vindas usa o seu Chrome, e automação pela
interface do Instagram vai contra os termos de uso. O sistema imita o ritmo de uma pessoa e para sozinho ao
primeiro sinal de restrição, mas a conta pode ser limitada. Por isso ele nasce em **modo simulação**: nada sai de
verdade até você ligar cada interruptor, de propósito.

> Se você usa o Claude Code ou o Codex, não precisa ler este manual inteiro: abra a pasta nele e peça para instalar
> o social seller. O `CLAUDE.md` conduz a conversa passo a passo. Este manual é o mesmo caminho, à mão.

---

## 1. O que você precisa

- macOS, Linux ou Windows com **Node.js 22 ou mais novo** (`node -v`).
- **Google Chrome** instalado.
- Uma conta **Business ou Creator** no Instagram, do seu negócio. É ela que comenta e conversa.
- Uma chave da **OpenRouter** só para este projeto (passo 3).
- Um app no **Meta for Developers** com o produto Instagram e uma conta na **Cloudflare** (passo 5). Sem eles, o
  sistema não responde ninguém.

## 2. Instalar

```bash
git clone https://github.com/PitterLopes/instagram-social-seller.git social-seller
cd social-seller
npm install
cp .env.example .env
cp config/business.example.json config/business.json
cp config/knowledge.example.md config/knowledge.md
```

Os dois arquivos de `config/` são **os únicos lugares** com dados reais do negócio, e nenhum dos dois vai para o
git:
- **`business.json`:** quem escreve e como fala (`owner.persona`), a empresa, os links, a oferta, os fatos que
  você pode provar (`claims.verified`) e o que cada parte do social seller faz (seção 2b);
- **`knowledge.md`:** tudo o que um atendente novo precisaria saber; a IA lê antes de cada resposta.

Troque todos os `{{...}}`: o sistema se recusa a ligar enquanto houver um. Depois de editar, reinicie o worker.

## 2b. O social seller no `business.json`

Cada parte liga e desliga sozinha; o comentário de cada campo em `src/lib/config.ts` explica os detalhes.

- **`postComments`:** comentários em posts recentes do seu público, achados pelas `hashtags`: as da **profissão**
  de quem compra e as dos assuntos da vida dele (fé, família, dinheiro, ideias), nunca as do seu produto. Use de 20
  a 40, com os grupos de assunto intercalados na lista: cada dia busca as próximas, e assim cobre assuntos
  diferentes. Cada comentário é escrito para aquele post, na sua voz,
  sem vender, sem link e sem o nome do produto: quem lê abre o seu perfil por curiosidade.
  - `perDay`: comece com 3 a 5;
  - `viral`: vídeos com conversa grande, onde o comentário puxa respostas. Ligue depois da primeira semana.
  - `light`: hashtags de humor e memes, com um limite próprio por dia (`perDay`, 2 por padrão).
  - Antes de escrever, a IA assiste ao post: o vídeo é transcrito e a imagem lida pelo modelo de mídia
    (`OPENROUTER_MODEL_MEDIA`). Se um post não serve, o próximo da reserva do dia entra no mesmo horário; se a
    reserva acaba e falta comentário, ela faz até 3 buscas extras no dia.
- **`comments`:** quem comenta nos **seus** posts.
  - `linkKeywords`: a palavra que os seus vídeos pedem ("comenta QUERO") recebe `dmInterest`, com o link;
  - quem pergunta o preço recebe `dmPrice`;
  - `replyAll`: todo o resto (elogio, emoji, pergunta) ganha um agradecimento público e `dmOpening` no direct;
  - `handledElsewhere`: palavras que outra automação responde. A Meta aceita **uma** mensagem privada por
    comentário, então duas automações na mesma palavra brigam.
- **`followers`:** a boas-vindas para quem começa a seguir (pelo Chrome).
- **`conversations`:** o direct.
  - `adoptInbound`: a IA assume quem escreve primeiro;
  - `ownerReplyHours`: depois desse tempo sem resposta sua numa conversa que você pegou, a IA responde;
  - `askReferral`: pede indicação a quem não vai comprar;
  - `competitorNames`: nomes que a IA nunca escreve;
  - `automationTexts`: o começo das mensagens que outra automação manda pela conta.
- **`tutorials`:** a página de ajuda com um link por tutorial. É lida uma vez por dia, e a IA manda o link exato
  da dúvida.
- **`links.campaign`:** o código de campanha da App Store por canal, para ver de onde vieram downloads e
  assinaturas.

## 3. A chave da OpenRouter

1. Entre em https://openrouter.ai/settings/keys e crie uma chave **nova, só para este projeto** (dê o nome
   "Social Seller"). Defina um **limite de crédito** na própria chave (US$ 20 é um bom começo).
2. Cole no `.env`, na linha `OPENROUTER_API_KEY=`. Nunca cole a chave no chat, em print ou em commit.
3. `OPENROUTER_MONTHLY_BUDGET_USD=20` é o teto do mês: ao chegar lá o sistema **pausa sozinho**.

Por que uma chave separada: o custo deste projeto aparece separado no painel da OpenRouter, e se ela vazar você
revoga só ela, sem mexer em mais nada.

**Quais modelos de IA ele usa, e por quê.** São dois, definidos no `.env` e já preenchidos no `.env.example`:

- `OPENROUTER_MODEL=deepseek/deepseek-v4-pro-0813` — escreve a primeira mensagem e decide cada resposta da
  conversa. Foi escolhido porque escreve bem em português, obedece a estrutura pedida (elogio real, quem escreve,
  pedido, o "não" também ajuda) e custa centavos: uma abertura sai por menos de US$ 0,01.
- `OPENROUTER_MODEL_FAST=deepseek/deepseek-v4.1-flash` — classifica a intenção de cada resposta recebida
  (interessado, pediu preço, não é quem decide, pediu para parar…). Tarefa simples, modelo barato e rápido.

Com 10 mensagens por dia e as conversas que elas geram, o gasto fica na casa de **US$ 1 a 3 por mês**. O teto
`OPENROUTER_MONTHLY_BUDGET_USD` pausa o sistema se passar. O raciocínio ("thinking") dos modelos fica desligado de
propósito: ligado, o DeepSeek estoura o tamanho da resposta e fica lento.

Dá para trocar qualquer um dos dois por outro modelo da OpenRouter só mudando a linha no `.env` (por exemplo
`anthropic/claude-sonnet-5-5` para a escrita, mais caro e um pouco melhor em nuance). O que não muda: o
verificador de afirmações roda sobre o texto de qualquer modelo, então um modelo "criativo demais" só gera mais
recusas e revisões humanas, não mensagens erradas. Se trocar, rode uma semana em simulação e leia as mensagens
no painel antes de ligar o envio real.

## 4. O Chrome com perfil dedicado (comentários e boas-vindas)

A API da Meta não comenta em posts de outras pessoas nem abre conversa com quem nunca escreveu. Isso sai pelo seu
Chrome, numa **janela separada**, com um **perfil separado** do seu pessoal (o Chrome 136+ exige isso para abrir a
porta de depuração).

macOS / Linux:

```bash
./scripts/chrome-debug.sh
```

Windows (PowerShell):

```powershell
.\scripts\chrome-debug.ps1
```

O script abre o Chrome com o perfil em `.chrome-profile/` e a porta de depuração em `127.0.0.1:9222`. Na janela
que abrir, **entre no Instagram uma vez** com a conta do negócio. O sistema abre a própria aba, digita e fecha a
aba; nunca toma o seu mouse nem o teclado.

Depois do login, `CHROME_HEADLESS=true` no `.env` faz esse Chrome rodar **sem janela**: ele nunca aparece nem rouba
o foco enquanto você trabalha. Para entrar de novo no Instagram (ou responder a um desafio de segurança),
`scripts/chrome-login.sh <nome>` abre a janela e, quando você a fecha, o Chrome invisível volta sozinho.

> **Segurança:** a porta de depuração dá controle total sobre essa sessão logada. Ela fica em `127.0.0.1`,
> nunca em `0.0.0.0`, e nunca numa máquina compartilhada. Se o Chrome não estiver aberto, o sistema **não** abre
> outro: registra "Chrome indisponível" e pausa a fila do navegador.

## 5. A API oficial da Meta (o direct e os comentários)

Sem esta parte, o sistema não responde ninguém: toda mensagem e todo comentário vão para "Precisa de você" no
painel, e você responde à mão. Com ela, a IA responde sozinha dentro das regras. Leva uma hora, e a maior parte é clicar
no Meta for Developers. Nada aqui pede a sua senha a ninguém: quem loga é você, no seu navegador.

1. **A caixa de entrada na Cloudflare** (pasta `relay/`): a Meta exige uma URL pública para entregar as mensagens,
   e esta é um Worker pequeno que as guarda até o seu computador buscar (funciona com o computador desligado; os
   eventos esperam até 14 dias). Com uma conta na Cloudflare: `cd relay && npm install && npx wrangler login &&
   npx wrangler deploy --name <um-nome-seu>-inbox`. Gere dois segredos longos e grave-os no Worker e no `.env`:
   `npx wrangler secret put VERIFY_TOKEN` (= `INSTAGRAM_WEBHOOK_VERIFY_TOKEN` no `.env`) e
   `npx wrangler secret put RELAY_TOKEN` (= `RELAY_TOKEN`). `RELAY_URL` no `.env` é a URL que o deploy imprimiu.
   O terceiro segredo, `APP_SECRET`, vem do passo 3.
2. **O app no Meta for Developers:** "Criar app", caso de uso **"Gerenciar mensagens e conteúdo no Instagram"**,
   conectado ao portfólio empresarial do seu negócio (se o portfólio já tiver a verificação da empresa, melhor:
   é ela que libera o uso para valer). Na página do caso de uso, aba "Configuração da API com login do Instagram":
   **"Add all required permissions"** (`instagram_business_basic`, `instagram_business_manage_comments`,
   `instagram_business_manage_messages`).
3. **A chave secreta** ("Chave secreta do app do Instagram" › Mostrar): copie para `INSTAGRAM_APP_SECRET` no `.env`
   e para o Worker (`npx wrangler secret put APP_SECRET` dentro de `relay/`). É com ela que o Worker confere que
   cada mensagem veio mesmo da Meta.
4. **O webhook:** na seção "3. Configurar webhooks", URL de callback `<RELAY_URL>/webhook` e o verify token do
   passo 1; "Verificar e salvar". Assine os campos **`messages`** (o direct) e **`comments`** (os comentários nos seus
   posts); o resto é ignorado.
5. **A conta como testadora:** em "Funções do app" › "Adicionar pessoas" › **Testador do Instagram**, o @ do seu
   negócio. O convite é aceito **no Instagram**, logado na conta do negócio (o Chrome dedicado do passo 4 serve):
   Configurações › Apps e sites › Convites de testador › Aceitar.
6. **O login da empresa:** na seção "4. Configurar o login da empresa no Instagram" › Configurar, URL de
   redirecionamento `<RELAY_URL>/oauth`. Salvar.
7. **O token, sem pop-up e sem senha.** Abra, no Chrome dedicado (já logado na conta do negócio), esta URL, trocando
   `<ID>` pelo "ID do app do Instagram" da página do caso de uso:
   `https://www.instagram.com/oauth/authorize?client_id=<ID>&redirect_uri=<RELAY_URL>/oauth&response_type=code&scope=instagram_business_basic,instagram_business_manage_messages,instagram_business_manage_comments`
   Clique em "Permitir". A página de volta (um 404 do Worker, normal) tem `?code=...` no endereço: esse código vale
   uma vez e troca-se por um token de curta duração em `POST https://api.instagram.com/oauth/access_token`
   (`client_id`, `client_secret`, `grant_type=authorization_code`, `redirect_uri`, `code`) e esse por um de 60 dias em
   `GET https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=...&access_token=...`.
   Grave o de 60 dias em `INSTAGRAM_PAGE_ACCESS_TOKEN`. Pegue o id da conta em
   `GET https://graph.instagram.com/v26.0/me?fields=id,user_id,username&access_token=...` e grave o **`user_id`** em
   `INSTAGRAM_BUSINESS_ACCOUNT_ID`. Por fim, inscreva a conta nas mensagens:
   `POST https://graph.instagram.com/v26.0/me/subscribed_apps?subscribed_fields=messages,comments&access_token=...`.
   (Alternativa: o botão "Adicionar conta" › "Gerar token" da própria página faz o mesmo por um pop-up, que o Chrome
   precisa permitir, e pede o login da conta do negócio ali.) **O token vence em 60 dias:** antes disso, renove com
   `GET https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=...` e troque no `.env`.
8. **Publicar o app** (menu "Publicar"): a Meta só entrega webhooks a app publicado. Para publicar ela exige, em
   Configurações › Básico, ícone 1024×1024, URL da política de privacidade, categoria e URL de exclusão de dados.
   Se ela disser "URL da política inválido", confira no Depurador de Compartilhamento (Ferramentas): o rastreador
   dela pode ter levado 429 do seu site; "Extrair novamente" costuma resolver.
9. **Teste:** na seção do webhook, "Teste" no campo `messages` › "Enviar para servidor". `GET <RELAY_URL>/health`
   mostra `total: 1`, e o worker local puxa o evento na próxima passada (ele descarta, porque não é lead: certo).

**Não é preciso pedir a "análise do app" à Meta** para conversar com os seus leads: com a conta do negócio como
testadora, o app publicado e o portfólio verificado, as respostas saem pela API. A análise só seria necessária para
oferecer o serviço a outras empresas (modo "Tech Provider", irreversível).

## 6. Rodar

Um comando sobe o painel e o worker:

```bash
npm run dev
```

Painel em **http://localhost:3100**, na página **Hoje**. A faixa no topo diz o estado: "Funcionando",
"Simulação" e o gasto de IA do mês, em reais e dólar. O worker agenda sozinho o dia:
- os comentários em posts do público, espaçados, no horário de operação;
- a leitura dos novos seguidores a cada 2 horas;
- a releitura da caixa de entrada a cada 10 minutos;
- a página de tutoriais, uma vez por dia.

As respostas do direct e dos comentários chegam pela caixa de entrada na Cloudflare a qualquer hora.

Para rodar sem o painel: `npm run worker`. Para rodar uma passada só: `npm run worker:once`.

## 6b. Prospecção fria (opcional, desligada por padrão)

Com `COLD_OUTREACH_ENABLED=true`, o sistema também busca perfis desconhecidos, lê, pontua e manda uma primeira
mensagem pelo Chrome. É o modo de maior risco para a conta; o social seller funciona sem ele.

- **Alvo:** quem já grava vídeo falando do próprio trabalho, ou está tentando. A profissão é só uma pista; o que
  qualifica é ter post público recente, de preferência Reels. Perfil sem post legível não é abordado: não há o que
  elogiar nem o que testar.
- **Antes de mandar, o sistema lê até 3 posts da pessoa** (legenda e data) e **passa a seguir** o perfil (só no envio
  real; `FOLLOW_BEFORE_DM=true` no `.env`).
- **A mensagem é honesta do começo ao fim:** começa elogiando um post real (a IA tem de apontar qual, e o código
  confere), diz quem você é e por que está escrevendo (com as palavras de `config/business.json › offer.founderStory`),
  pede o teste e o feedback, e deixa claro que um "não faz sentido para mim" também ajuda. Sem link, sem preço, sem
  promessa. Escrita como quem digita no celular, nunca como uma empresa.
- **Três variantes no experimento** (pedido completo, curta, de colega), medidas pela taxa de resposta.
- **Ritmo:** comece com 5 mensagens por dia e suba devagar. O teto mora em dois lugares: no painel
  (`limits.override`, lido a cada envio) e no `.env` (`MAX_DMS_PER_DAY`, `WARMUP_START_PER_DAY`,
  `WARMUP_STEP_PER_WEEK`). Para mudar, mude os dois.

## 7. Testar, na ordem certa

1. **Simulação completa, sem internet:** `npm run simulate`. Roda o fluxo inteiro com um Instagram falso, uma IA
   falsa e uma API falsa, e escreve `data/simulation-report.md`. Serve para ver o caminho de ponta a ponta.
2. **Ensaio com o Instagram de verdade:** com o Chrome do passo 4 logado e a Meta configurada, `npm run dev`. Com os
   interruptores desligados, o sistema faz tudo e **não publica nada**:
   - os comentários em posts do público ficam no registro;
   - as respostas aos seus comentários ficam na linha do tempo, marcadas "Simulada";
   - a boas-vindas é digitada e apagada.

   Leia tudo no painel (Hoje e Conversas) e ajuste o `business.json` até gostar.
3. **Ligar de verdade, só quando você autorizar,** um interruptor de cada vez, reiniciando depois de mudar o
   `.env`:
   - `COMMENT_REPLIES_ENABLED=true`: respostas aos comentários dos seus posts (API oficial);
   - `POST_COMMENTS_ENABLED=true`: comentários nos posts do público (Chrome);
   - `BROWSER_SEND_ENABLED=true` e, na faixa do topo, **"Ligar envio real"**: boas-vindas e qualquer mensagem
     pelo Chrome.

   As respostas do direct pela API saem assim que a Meta estiver configurada.

## 8. Pausar, retomar e os limites

- **Pausar tudo**: botão vermelho na faixa do topo (ou qualquer alerta do Instagram, erro repetido, orçamento
  de IA ou pedido de parar em excesso: o sistema pausa sozinho e abre uma exceção dizendo por quê).
- **Retomar tudo**: o mesmo botão. Antes, veja **Precisa de você**.
- **Limites**: aba Ajustes. O `.env` é o teto; no painel você só aperta (menos mensagens por dia, intervalo
  maior, horário mais curto).
- **Não contatar**: aba Registro. Quem pede para parar entra sozinho e nunca mais recebe nada, por nenhum canal.

## 9. Backup e restauração

- Backup automático uma vez por dia em `backups/` (os 30 últimos ficam). Para fazer agora: `npm run db:backup`.
- Restaurar: pare o painel e o worker (Ctrl+C), depois
  ```bash
  npm run db:restore -- backups/prospector-<data>.db
  ```
  O arquivo atual fica guardado como `.before-restore`, então dá para voltar atrás.

## 10. Se a chave vazar

1. OpenRouter: https://openrouter.ai/settings/keys → revogue a chave, crie outra, atualize o `.env`.
2. Meta: no app, Configurações › Básico › **redefinir o App Secret**; gere um novo token da Página; atualize o `.env`.
3. Reinicie `npm run dev`. Os leads, as conversas e o histórico ficam no `data/prospector.db`, nada se perde.
4. Se a sessão do Instagram puder ter sido exposta, troque a senha da conta e saia dos outros aparelhos.

## 11. O que o painel mostra

- **Hoje:** o que o social seller fez no dia (comentários, respostas, boas-vindas, quem escreveu, links
  enviados), quem espera você, os últimos 30 dias, as conversas recentes e os comentários do dia.
- **Conversas:** cada pessoa, por etapa, com a linha do tempo e as ações.
- **Precisa de você:** uma linha por pessoa que espera uma resposta sua, e os avisos do sistema agrupados. A espera
  some sozinha quando alguém responde.
- **Custos:** a IA do mês em reais e dólar, por finalidade.
- **Ajustes:** limites e integrações.
- **Mais:** a fila de tarefas, o registro de tudo (com a lista de não contatar) e os experimentos.

O painel abre no idioma do negócio (`icp.languages`) e muda no seletor **PT · EN · ES** do topo.

Marque "Cadastrado" e "Cliente ativo" à mão no lead quando souber: a App Store não diz quem instalou a partir de
uma DM, e são esses dois números que dizem se a prospecção paga a conta.

## 12. Segunda instância: outro produto, mesmo código

O sistema não sabe de produto nenhum: tudo o que é de um negócio mora em `config/business.json` (empresa, oferta,
história de quem escreve, posicionamento, fatos verificados, público, hashtags, links por nicho e WhatsApp), no
`.env` (chaves, token da Meta, conta, portas) e nas pastas ignoradas pelo git (`.chrome-profile/`, `data/`). Para
prospectar para outro produto, **clona-se o mesmo repositório em outra pasta** e preenche-se essas três coisas.
Correção de código vai para o repositório e chega às duas cópias com `git pull`; cada cópia reinicia o seu worker.

**O que separa as instâncias na mesma máquina:**

| | 1ª instância | 2ª instância |
|---|---|---|
| Pasta | `~/prospector` | `~/outro-produto/prospector` |
| Chrome dedicado | porta 9222 | `CHROME_DEBUG_PORT=9223 scripts/chrome-debug.sh` (perfil próprio) |
| Painel | 3100 | `PANEL_PORT=3101` no `.env` |
| Caixa de entrada | Worker `<produto-1>-inbox` | `npx wrangler deploy --name <produto-2>-inbox` + segredos próprios |
| App da Meta | app do produto 1 | app próprio, no portfólio da empresa 2 |
| Chave OpenRouter | uma por produto, com limite próprio | idem |

**Como a segunda instância foi montada (receita para o próximo produto):**

1. Clone, `npm install`, `.env` a partir do `.env.example` com as portas e a URL do Worker novo.
2. Chrome dedicado na porta nova; a pessoa loga o Instagram do produto nele. **A janela tem de ter largura de
   desktop**: com 744 px o Instagram serve o layout de celular e a caixa de mensagem não fica onde o worker procura
   (o script passou a abrir com 1440 px).
3. Worker da caixa de entrada publicado com outro nome; `VERIFY_TOKEN` e `RELAY_TOKEN` gerados; `APP_SECRET`
   depois do app da Meta.
4. No Meta for Developers: app novo (caso de uso Instagram) **no portfólio da empresa** (já com verificação de
   empresa e de acesso); "Add all required permissions"; webhook com a URL do Worker e o verify token (a Meta
   assina todos os campos; `messages` e `comments` importam); a conta do Instagram como **Testadora do Instagram** (o convite
   se aceita no Instagram, em Configurações › Apps e sites, pelo Chrome dedicado); login da empresa com a URL de
   redirecionamento `…workers.dev/oauth`; ficha do app (ícone 1024, política, termos, exclusão de dados, categoria)
   e **Publicar**. Se a Meta disser "URL da política inválido", confira no Depurador de Compartilhamento: um site
   pode devolver 429 ao rastreador dela; "Extrair novamente" resolve.
5. **O token sem senha nenhuma:** a URL de autorização (`instagram.com/oauth/authorize?client_id=<id do app
   Instagram>&redirect_uri=…/oauth&response_type=code&scope=instagram_business_basic,instagram_business_manage_messages,instagram_business_manage_comments`)
   aberta no Chrome dedicado (já logado), "Permitir", o `code` lido da URL de volta, trocado em
   `api.instagram.com/oauth/access_token` e depois em `graph.instagram.com/access_token?grant_type=ig_exchange_token`
   (60 dias; renovar com `refresh_access_token` antes). `POST /me/subscribed_apps?subscribed_fields=messages`.
   O id da conta para o `.env` é o `user_id` de `/me?fields=id,user_id,username`.
6. Chave OpenRouter nova, `business.json` preenchido (a partir da landing page e do que você pode provar), `npm run dev`,
   simulação, e só então o envio real.

## 13. Histórico e estado

O que aconteceu no piloto de cada negócio (datas, decisões de cota, conversas, lições do Instagram) fica num diário
`docs/piloto-AAAA-MM.md` **na máquina do negócio, fora do git**: tem nomes e conversas de clientes. Este manual
descreve o sistema, não um operador. As lições que valem para todo mundo viram código, teste e comentário.

## 14. Outras redes (planejado, não construído)

O sistema foi desenhado com a rede isolada numa camada. É genérico (e serve a qualquer rede): o banco e os
estados do lead, a fila de jobs, a IA que escreve e conduz, o verificador de afirmações, os experimentos de
abordagem, o follow-up único, os disjuntores, a cota e o ritmo, o painel. É do Instagram: a implementação do
navegador (buscar perfis, ler perfil, mandar a primeira mensagem, detectar restrição), a continuação pela API da
Meta e a pontuação por Reels e seguidores.

**Para o LinkedIn** seria preciso: (1) um adaptador de navegador novo (busca por cargo, setor e palavra-chave;
leitura de cabeçalho, "sobre" e atividade; detecção de restrição); (2) o primeiro contato em dois passos —
**pedido de conexão → aceite → mensagem** — com dois estados a mais no funil, lembrando que a nota do convite tem
300 caracteres e, em contas gratuitas, só algumas por mês levam nota; (3) a leitura das respostas também pelo
navegador, varrendo a caixa de mensagens a cada poucos minutos, porque o LinkedIn não tem API de mensagens
aberta; (4) pontuação por cargo, setor, tamanho de empresa e atividade recente, num bloco de público por rede no
`business.json`; (5) limites conservadores: 15 a 20 convites por dia, 100 por semana — a conta é o seu perfil
pessoal, e o LinkedIn restringe mais rápido que o Instagram. Esforço: dois ou três dias de código depois de o fluxo
do Instagram estar aprovado, mais uma semana em simulação para calibrar os seletores da interface.

**As outras:**

| Rede | Primeiro contato | Resposta | Observação |
|---|---|---|---|
| Facebook (Páginas) | mensagem pela Página, API oficial do Messenger | API oficial | o mais parecido com o que existe; mesmo app da Meta |
| LinkedIn | navegador (convite + mensagem) | navegador | o mais arriscado para a conta |
| TikTok | navegador | navegador | sem API de DM |
| X | API paga de DM | API | abordagem fria por DM rende pouco |
| WhatsApp | não serve para frio: a API exige opt-in e modelos aprovados | | bom como destino, não como origem |

Ordem recomendada quando chegar a hora: Facebook primeiro (barato, mesma API), LinkedIn depois.

## 15. Rodar como serviço do macOS (sem terminal)

Painel, worker e Chrome dedicado morrem com a aba de terminal que os abriu, e um reinício do Mac derruba os três.
No macOS, registre-os como agentes de login, uma vez por instância:

```bash
scripts/launchd/install.sh minhaempresa
```

Isso cria três agentes (`br.prospector.<nome>.chrome`, `.panel`, `.worker`) em `~/Library/LaunchAgents`, que
sobem no login e voltam sozinhos se caírem; o worker espera o Chrome responder antes de começar. Os logs ficam em
`logs/launchd-*.log` na pasta da instância. Para parar um deles à mão, `launchctl bootout gui/$(id -u)/br.prospector.<nome>.<serviço>`;
para tirar tudo, `scripts/launchd/install.sh <nome> remove`. Depois de registrar, não abra o worker nem o painel
pelo terminal: seriam dois processos no mesmo Chrome (ver o caso do worker fantasma no diário). Fechar a janela do
Chrome dedicado o faz reabrir em segundos; para fechá-lo de verdade, pare o agente.

## 16. O tempo de resposta é humano

Ninguém responde uma DM em segundos. A resposta a quem escreve espera um tempo aleatório entre
`REPLY_DELAY_MIN_SECONDS` e `REPLY_DELAY_MAX_SECONDS` (90 s a 7 min, no `.env`), mais o tempo de "digitar" o
texto (uns 12 centésimos por letra, até 2 min). Se a pessoa escrever de novo antes de a resposta sair, a resposta
antiga é cancelada e a nova mensagem é respondida junto com a anterior. O follow-up e a primeira DM não mudam.

## 17. Três ajustes de abordagem que vivem no `config/business.json`

- **O que o elogio da abertura olha** (`offer.complimentFocus`): `"post"` (o padrão) obriga a mensagem a elogiar
  um post real da lista e recusa a que não cita nenhum; `"profile"` elogia o conjunto do perfil (o que a pessoa
  faz, para quem, a constância de aparecer em vídeo) e diz que quem escreve entende a dificuldade de criar conteúdo
  sem time, antes de oferecer o produto. Use `"profile"` quando o detalhe de um post não liga com o que vem depois.
- **Em que línguas os leads publicam** (`icp.languages`, padrão `["pt-BR"]`): com `["pt-BR", "en"]` o perfil em
  inglês qualifica, a abertura e as respostas saem em inglês para ele (o código lê a língua da bio e das legendas) e
  o verificador de afirmações lê promessas em inglês também. Ponha o link da loja sem país
  (`https://apps.apple.com/app/id…`) e os preços das duas moedas nas afirmações verificadas.
- **Quem está fora do público, dito em palavras** (`icp.excludeTerms`, padrão vazio): termos que, no nome, na bio ou na
  categoria, tiram o perfil da fila ("clínica", "imobiliária", "celular"). E `icp.requireKeyword: true` exige que
  pelo menos uma palavra-chave do perfil ideal apareça no perfil: serve para o negócio cujo público é definido pelo
  ramo (contadores, software houses), e não pelo comportamento (quem grava vídeo).
- **Concorrentes nunca são leads** (`icp.competitorTerms`: o que o concorrente vende, nas palavras de uma bio): o código barra, pela bio, pelo nome, pela categoria e pelo link, quem se
  apresenta como produto (app de teleprompter, roteiro ou legenda por IA, ferramenta de criação de vídeo), e não
  pelo que a pessoa diz nas legendas: a criadora que conta qual app usa continua sendo lead.

### Descoberta pelos comentários de vídeos virais

Toda busca por hashtag ou palavra é um grid de posts. O navegador já visitava cada post para saber o autor; agora
lê também quantos comentários ele tem. Um post com `VIRAL_MIN_COMMENTS` comentários ou mais (30, no `.env`) é
tratado como viral: dos `VIRAL_POSTS_PER_QUERY` mais comentados da busca (3), o navegador lê quem comentou
(`COMMENTERS_PER_VIRAL_POST` por post, 8) e registra cada autor como lead com a origem `comments`, o link do post
e a contagem. Quem comenta num vídeo sobre o assunto já mostrou interesse; dali passa pelos mesmos filtros e pela
mesma fila de todo mundo. Com o envio real ligado, o comentário da pessoa recebe um **like** na hora da leitura:
é o primeiro toque, antes do follow e da DM. O autor do post e a sua própria conta ficam de fora.
`VIRAL_POSTS_PER_QUERY=0` desliga. Também dá para colar o link de um post ou reel direto em Conversas › "Adicionar ou buscar perfis
agora", para ler os comentários de um vídeo escolhido à mão.
