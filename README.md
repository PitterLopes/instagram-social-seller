**Português** · [English](./README.en.md) · [Español](./README.es.md)

# Social Seller — o seu vendedor de Instagram, com IA

Um sistema que roda no seu computador e faz o trabalho de um social seller (e de um SDR) no Instagram do seu
negócio, no seu tom de voz, 24 horas por dia:

- **Atrai:** faz 10 comentários por dia (você escolhe quantos) em posts recentes de onde o seu público circula:
  profissão, fé, família, dinheiro, ideias e até memes. Antes de escrever, **assiste ao vídeo** (transcreve a fala e
  lê a tela) e comenta o que foi dito, de um jeito que faz quem lê abrir o seu perfil. Nunca vende ali. Se um post
  não serve, outro da reserva entra no lugar.
- **Recebe:** responde quem comenta nos seus posts (em público e no direct, com o link), e manda boas-vindas para
  quem começa a seguir.
- **Conversa:** responde o direct em minutos, entende foto, print, áudio e vídeo, tira dúvida com a sua base de
  conhecimento (e o link exato do tutorial), manda o link de compra na hora certa, pede indicação a quem não vai
  comprar, e leva cada conversa até o fim.
- **Não deixa ninguém esperando:** relê a caixa de entrada a cada 10 minutos; se você assumiu uma conversa e não
  respondeu em 2 horas, responde por você; avisa no Mac o que só você pode decidir.
- **Mostra tudo** num painel (em português, inglês ou espanhol): o que fez hoje, quem espera você, cada conversa, e quanto a IA custou (em reais e
  dólar).

Ele nasceu no [Scriptroom](https://scriptroom.online), um app de teleprompter, e **não sabe de produto nenhum**:
tudo o que é do seu negócio mora em dois arquivos de configuração (`config/business.json` e
`config/knowledge.md`). O código é o mesmo para qualquer empresa.

## O jeito mais fácil: deixe uma IA instalar com você

Você não precisa saber programar. Abra o [Claude Code](https://claude.com/claude-code) (ou o Codex) e cole:

> Quero instalar o social seller deste repositório para o meu negócio: https://github.com/PitterLopes/instagram-social-seller

O arquivo [`CLAUDE.md`](./CLAUDE.md) (e o [`AGENTS.md`](./AGENTS.md), para o Codex) ensina a IA a conduzir tudo
como uma conversa, um passo de cada vez:

1. pergunta sobre o seu negócio e lê o seu site;
2. escreve a configuração e a base de conhecimento, e **mostra as mensagens para você aprovar**;
3. instala o sistema e cria as chaves com você (sem nunca ver nem digitar a sua senha);
4. abre o Chrome dedicado para você entrar no Instagram do negócio;
5. conecta a API oficial da Meta (para as respostas no direct e nos comentários);
6. roda em **simulação**, mostra o que a IA escreveria, e ajusta até você gostar;
7. só liga de verdade quando você disser, com poucas mensagens por dia no começo.

## O que você precisa

- Um **Mac** (recomendado: o sistema roda como serviço e liga sozinho), Windows ou Linux, com **Node.js 22** e
  **Google Chrome**.
- Uma conta **profissional** do Instagram (Business ou Creator) do seu negócio.
- Uma conta na [OpenRouter](https://openrouter.ai), que roda a IA: alguns reais por mês.
- Uma conta de desenvolvedor na [Meta for Developers](https://developers.facebook.com) e uma na
  [Cloudflare](https://cloudflare.com), ambas grátis.

**Sobre o risco:** responder pelo direct e pelos comentários usa a API oficial da Meta. Comentar em posts de outras
pessoas e mandar boas-vindas usa o seu Chrome, e automação de navegador contraria os termos do Instagram: a conta
pode ser restringida. O sistema trabalha devagar, em horário comercial, com poucos comentários por dia, e para
sozinho ao primeiro sinal de restrição.

## Passo a passo (para quem prefere fazer sozinho)

O manual completo está em **[SETUP.md](./SETUP.md)**. Em resumo:

```bash
git clone https://github.com/PitterLopes/instagram-social-seller.git social-seller
cd social-seller
npm install
cp .env.example .env
cp config/business.example.json config/business.json
cp config/knowledge.example.md config/knowledge.md
```

Preencha os dois arquivos de `config/` (o sistema se recusa a ligar enquanto houver um `{{...}}`), a chave da
OpenRouter no `.env`, abra o Chrome dedicado (`scripts/chrome-debug.sh`), configure a Meta (seção 5 do SETUP) e
rode `npm run dev`. O painel abre em http://localhost:3100, em modo simulação.

## As IAs que ele usa, e quanto custa

Tudo passa pela [OpenRouter](https://openrouter.ai), com uma chave só e um teto de gasto por mês
(`OPENROUTER_MONTHLY_BUDGET_USD`, US$ 20 por padrão: ao chegar nele, o sistema pausa sozinho). Três modelos, cada
um no que faz melhor:

| Modelo | Para quê | Variável no `.env` |
|---|---|---|
| DeepSeek V4 Pro | escrever as respostas do direct, os comentários e os lembretes | `OPENROUTER_MODEL` |
| DeepSeek V4.1 Flash | entender rápido o que a pessoa quis dizer | `OPENROUTER_MODEL_FAST` |
| Gemini 3.8 Flash | assistir e transcrever vídeos, ouvir áudios, ler fotos e prints | `OPENROUTER_MODEL_MEDIA` |

**Custo real**, medido no primeiro negócio que usa o sistema (novembro de 2026). O volume: 10 comentários por dia em
posts do público, uns 40 conversas no direct por mês e todo comentário nos próprios posts respondido.

| O que a IA faz | Custo por uso | Por dia | Por mês |
|---|---|---|---|
| Conversar no direct (entender, responder, lembrar) | ~US$ 0,008 por resposta | US$ 0,10 | US$ 2,90 |
| Responder comentários nos seus posts | ~US$ 0,009 | US$ 0,02 | US$ 0,55 |
| Assistir ao post antes de comentar (transcrever o vídeo) | ~US$ 0,004 | US$ 0,05 | US$ 1,40 |
| Escrever o comentário em posts do público | ~US$ 0,0015 | US$ 0,02 | US$ 0,60 |
| Ver fotos, áudios e vídeos que chegam no direct | ~US$ 0,001 | menos de US$ 0,01 | US$ 0,06 |
| **Total** | | **~US$ 0,18 (R$ 1)** | **~US$ 5,50 (R$ 30)** |

O custo cresce com o volume de conversas: o dobro de conversas, perto do dobro do custo da primeira linha. O painel
mostra o gasto do mês em reais e em dólar, por finalidade, na página "Custos".

## O que protege a sua conta e os seus clientes

- **Nada de inventar:** preço, prazo e recurso só saem se estiverem na lista do que você provou; um verificador
  barra o resto antes de enviar.
- **Ritmo humano:** poucos comentários por dia, espaçados, em horário comercial; pausa entre páginas.
- **Disjuntores:** falhas seguidas, pedidos de "pare" ou qualquer sinal de restrição do Instagram param tudo.
- **Respeito:** quem diz "não" nunca mais recebe nada; ninguém recebe duas vezes a mesma primeira mensagem; as suas
  conversas pessoais ficam com você.
- **Você no controle:** um botão pausa tudo; o envio real tem dois interruptores; o que só você decide (reembolso,
  parceria) espera por você.

## Para desenvolvedores

Next.js + React, TypeScript, SQLite (Drizzle), Playwright sobre o Chrome dedicado (CDP), OpenRouter, API do
Instagram (Graph) e um Cloudflare Worker para os webhooks. `npm run check` roda lint, tipos, testes e build;
`npm run simulate` roda o fluxo inteiro com Instagram, IA e API falsos. Arquitetura em
[docs/architecture.md](./docs/architecture.md).

## Licença e responsabilidade

Use por sua conta e risco, com a sua própria conta e as suas próprias chaves. O sistema é honesto por desenho (diz
quem é, não inventa, aceita um "não"), mas quem assina cada mensagem é você.
