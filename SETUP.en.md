[Português](./SETUP.md) · **English** · [Español](./SETUP.es.md)

# Social Seller — operator's manual

This system is your business's Instagram salesperson, with AI. It **attracts** (comments on recent and viral
posts from your audience), **welcomes** (replies to people who comment on your posts, in public and in a DM, and
greets new followers), **talks** in DMs all the way to the sale (through **Meta's official API**), and **leaves no
one waiting** (rechecks the inbox, replies when you go quiet, alerts you on your Mac). It runs only on your
machine. Nothing goes to any server other than OpenRouter (the AI), Meta (the API) and your inbox on Cloudflare
(the webhooks). Everything about your business lives in `config/business.json` and `config/knowledge.md`; the
rest of the code knows nothing about any product.

**Before you start, the honest warning:** replies in DMs and comments use the official API and follow Meta's
rules. Commenting on other people's posts and sending welcome messages, however, uses your Chrome, and automating
the Instagram interface goes against its terms of use. The system imitates a person's pace and stops on its own at
the first sign of a restriction, but the account can be limited. That is why it starts in **simulation mode**:
nothing goes out for real until you turn on each switch, on purpose.

> If you use Claude Code or Codex, you don't need to read this whole manual: open the folder in it and ask it to
> install the social seller. `CLAUDE.md` guides the conversation step by step. This manual is the same path, by
> hand.

---

## 1. What you need

- macOS, Linux or Windows with **Node.js 22 or newer** (`node -v`).
- **Google Chrome** installed.
- A **Business or Creator** Instagram account for your business. This is the account that comments and talks.
- An **OpenRouter** key just for this project (step 3).
- An app on **Meta for Developers** with the Instagram product, and a **Cloudflare** account (step 5). Without
  them, the system doesn't reply to anyone.

## 2. Install

```bash
git clone https://github.com/PitterLopes/instagram-social-seller.git social-seller
cd social-seller
npm install
cp .env.example .env
cp config/business.example.json config/business.json
cp config/knowledge.example.md config/knowledge.md
```

The two files in `config/` are **the only places** with real business data, and neither of them goes into git:
- **`business.json`:** who writes and how they talk (`owner.persona`), the company, the links, the offer, the
  facts you can prove (`claims.verified`) and what each part of the social seller does (section 2b);
- **`knowledge.md`:** everything a new support person would need to know; the AI reads it before every reply.

Replace every `{{...}}`: the system refuses to start while any is left. After editing, restart the worker.

## 2b. The social seller in `business.json`

Each part turns on and off on its own; the comment on each field in `src/lib/config.ts` explains the details.

- **`postComments`:** comments on recent posts from your audience, found through the `hashtags`: those of your
  buyer's **profession** and those of the subjects of their life (faith, family, money, ideas), never those of your
  product. Use 20 to 40, with the subject groups interleaved in the list: each day searches the next ones, so it
  covers different subjects. Each comment is written for that post, in your voice, without selling, without a link
  and without the product name: readers open your profile out of curiosity.
  - `perDay`: start with 3 to 5;
  - `viral`: videos with a big conversation, where the comment draws replies. Turn it on after the first week.
  - `light`: humor and meme hashtags, with their own daily limit (`perDay`, 2 by default).
  - Before writing, the AI watches the post: the video is transcribed and the picture read by the media model
    (`OPENROUTER_MODEL_MEDIA`). If a post doesn't work, the next one from the day's reserve takes the same time slot;
    if the reserve runs out and comments are still missing, it runs up to 3 extra searches that day.
- **`comments`:** people who comment on **your** posts.
  - `linkKeywords`: the word your videos ask for ("comment WANT") gets `dmInterest`, with the link;
  - people who ask about the price get `dmPrice`;
  - `replyAll`: everything else (praise, emoji, question) gets a public thank-you and `dmOpening` in a DM;
  - `handledElsewhere`: words that another automation answers. Meta allows **one** private message per comment,
    so two automations on the same word fight each other.
- **`followers`:** the welcome message for new followers (through Chrome).
- **`conversations`:** the DMs.
  - `adoptInbound`: the AI takes over anyone who writes first;
  - `ownerReplyHours`: after this much time without a reply from you in a conversation you took over, the AI
    replies;
  - `askReferral`: asks people who won't buy for a referral;
  - `competitorNames`: names the AI never writes;
  - `automationTexts`: the beginning of the messages another automation sends from the account.
- **`tutorials`:** the help page with one link per tutorial. It is read once a day, and the AI sends the exact
  link for the question.
- **`links.campaign`:** the App Store campaign code for each channel, to see where downloads and subscriptions
  came from.

## 3. The OpenRouter key

1. Go to https://openrouter.ai/settings/keys and create a **new key, just for this project** (name it
   "Social Seller"). Set a **credit limit** on the key itself (US$ 20 is a good start).
2. Paste it into `.env`, on the `OPENROUTER_API_KEY=` line. Never paste the key into a chat, a screenshot or a
   commit.
3. `OPENROUTER_MONTHLY_BUDGET_USD=20` is the monthly ceiling: when it is reached, the system **pauses on its own**.

Why a separate key: this project's cost shows up separately in the OpenRouter dashboard, and if it leaks you
revoke only that key, without touching anything else.

**Which AI models it uses, and why.** There are two, set in `.env` and already filled in `.env.example`:

- `OPENROUTER_MODEL=deepseek/deepseek-v4-pro-0813` — writes the first message and decides each reply in the
  conversation. It was chosen because it writes well in Portuguese, follows the requested structure (genuine
  compliment, who is writing, the ask, the "no" helps too) and costs cents: an opening costs less than US$ 0.01.
- `OPENROUTER_MODEL_FAST=deepseek/deepseek-v4.1-flash` — classifies the intent of each reply received
  (interested, asked for the price, isn't the decision-maker, asked to stop…). A simple task, a cheap and fast
  model.

With 10 messages a day and the conversations they generate, spending stays around **US$ 1 to 3 per month**. The
`OPENROUTER_MONTHLY_BUDGET_USD` ceiling pauses the system if it goes over. The models' reasoning ("thinking") is
turned off on purpose: when it's on, DeepSeek overruns the response size and gets slow.

You can swap either of the two for another OpenRouter model just by changing the line in `.env` (for example
`anthropic/claude-sonnet-5-5` for the writing, more expensive and a bit better at nuance). What doesn't change:
the claims checker runs on the text from any model, so an "overly creative" model only produces more refusals and
human reviews, not wrong messages. If you switch, run a week in simulation and read the messages on the dashboard
before turning on real sending.

## 4. Chrome with a dedicated profile (comments and welcome messages)

Meta's API doesn't comment on other people's posts or start a conversation with someone who has never written to
you. That goes through your Chrome, in a **separate window**, with a **profile separate** from your personal one
(Chrome 136+ requires this to open the debugging port).

macOS / Linux:

```bash
./scripts/chrome-debug.sh
```

Windows (PowerShell):

```powershell
.\scripts\chrome-debug.ps1
```

The script opens Chrome with the profile in `.chrome-profile/` and the debugging port at `127.0.0.1:9222`. In the
window that opens, **log in to Instagram once** with the business account. The system opens its own tab, types and
closes the tab; it never takes over your mouse or keyboard.

After logging in, `CHROME_HEADLESS=true` in `.env` makes this Chrome run **without a window**: it never shows up
or steals focus while you work. To log in to Instagram again (or answer a security challenge),
`scripts/chrome-login.sh <name>` opens the window and, when you close it, the invisible Chrome comes back on its
own.

> **Security:** the debugging port gives full control over that logged-in session. It stays on `127.0.0.1`,
> never on `0.0.0.0`, and never on a shared machine. If Chrome isn't open, the system does **not** open another
> one: it logs "Chrome unavailable" and pauses the browser queue.

## 5. Meta's official API (DMs and comments)

Without this part, the system doesn't reply to anyone: every message and every comment goes to **"Precisa de
você"** ("Needs you") on the dashboard, and you reply by hand. With it, the AI replies on its own within the rules.
It takes about an hour, and most of it is clicking around in Meta for Developers. Nothing here asks anyone for your
password: you are the one who logs in, in your own browser.

> The Meta screens below are named as they appear in English. If your Meta account is in another language, the
> labels will be translated, but the order is the same.

1. **The inbox on Cloudflare** (the `relay/` folder): Meta requires a public URL to deliver messages, and this is
   a small Worker that holds them until your computer fetches them (it works with your computer off; events wait
   up to 14 days). With a Cloudflare account: `cd relay && npm install && npx wrangler login &&
   npx wrangler deploy --name <a-name-of-yours>-inbox`. Generate two long secrets and save them in the Worker and
   in `.env`: `npx wrangler secret put VERIFY_TOKEN` (= `INSTAGRAM_WEBHOOK_VERIFY_TOKEN` in `.env`) and
   `npx wrangler secret put RELAY_TOKEN` (= `RELAY_TOKEN`). `RELAY_URL` in `.env` is the URL the deploy printed.
   The third secret, `APP_SECRET`, comes from step 3.
2. **The app on Meta for Developers:** "Create app", use case **"Manage messaging & content on Instagram"**,
   connected to your business's business portfolio (if the portfolio already has business verification, even
   better: that is what unlocks real use). On the use case page, "API setup with Instagram login" tab:
   **"Add all required permissions"** (`instagram_business_basic`, `instagram_business_manage_comments`,
   `instagram_business_manage_messages`).
3. **The secret key** ("Instagram app secret" › Show): copy it to `INSTAGRAM_APP_SECRET` in `.env` and to the
   Worker (`npx wrangler secret put APP_SECRET` inside `relay/`). This is how the Worker checks that each message
   really came from Meta.
4. **The webhook:** in the "3. Configure webhooks" section, callback URL `<RELAY_URL>/webhook` and the verify
   token from step 1; "Verify and save". Subscribe to the **`messages`** (DMs) and **`comments`** (comments on
   your posts) fields; the rest is ignored.
5. **The account as a tester:** in "App roles" › "Add People" › **Instagram Tester**, your business's @. The
   invitation is accepted **on Instagram**, logged in to the business account (the dedicated Chrome from step 4
   works): Settings › Apps and websites › Tester invites › Accept.
6. **Business login:** in the "4. Set up Instagram business login" section › Set up, redirect URL
   `<RELAY_URL>/oauth`. Save.
7. **The token, with no pop-up and no password.** In the dedicated Chrome (already logged in to the business
   account), open this URL, replacing `<ID>` with the "Instagram app ID" from the use case page:
   `https://www.instagram.com/oauth/authorize?client_id=<ID>&redirect_uri=<RELAY_URL>/oauth&response_type=code&scope=instagram_business_basic,instagram_business_manage_messages,instagram_business_manage_comments`
   Click "Allow". The page you land on (a 404 from the Worker, which is normal) has `?code=...` in the address:
   that code works once and is exchanged for a short-lived token at
   `POST https://api.instagram.com/oauth/access_token`
   (`client_id`, `client_secret`, `grant_type=authorization_code`, `redirect_uri`, `code`), and that one for a
   60-day token at
   `GET https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=...&access_token=...`.
   Save the 60-day token in `INSTAGRAM_PAGE_ACCESS_TOKEN`. Get the account id at
   `GET https://graph.instagram.com/v26.0/me?fields=id,user_id,username&access_token=...` and save the
   **`user_id`** in `INSTAGRAM_BUSINESS_ACCOUNT_ID`. Finally, subscribe the account to messages:
   `POST https://graph.instagram.com/v26.0/me/subscribed_apps?subscribed_fields=messages,comments&access_token=...`.
   (Alternative: the page's own "Add account" › "Generate token" button does the same through a pop-up, which
   Chrome needs to allow, and asks for the business account login there.) **The token expires in 60 days:**
   before then, renew it with
   `GET https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=...` and
   replace it in `.env`.
8. **Publish the app** ("Publish" menu): Meta only delivers webhooks to a published app. To publish, it requires,
   in App settings › Basic, a 1024×1024 icon, a privacy policy URL, a category and a data deletion URL. If it
   says the privacy policy URL is invalid, check it in the Sharing Debugger (Tools): its crawler may have gotten a
   429 from your site; "Scrape Again" usually fixes it.
9. **Test:** in the webhook section, "Test" on the `messages` field › "Send to server". `GET <RELAY_URL>/health`
   shows `total: 1`, and the local worker pulls the event on its next pass (it discards it, because it isn't a
   lead: that's correct).

**You don't need to request Meta's "App Review"** to talk with your leads: with the business account as a
tester, the app published and the portfolio verified, replies go out through the API. The review would only be
needed to offer the service to other companies ("Tech Provider" mode, irreversible).

## 6. Run

One command starts the dashboard and the worker:

```bash
npm run dev
```

The dashboard is at **http://localhost:3100**, on the **"Hoje"** ("Today") page. The bar at the top shows the
status: "Funcionando" ("Running"), "Simulação" ("Simulation") and the month's AI spending, in Brazilian reais and
US dollars. The worker schedules the day on its own:
- comments on your audience's posts, spaced out, during operating hours;
- checking for new followers every 2 hours;
- rechecking the inbox every 10 minutes;
- the tutorials page, once a day.

Operating hours follow `OPERATING_TIMEZONE` in `.env`, which defaults to `America/Sao_Paulo`; change it to your
own timezone. The reais figure uses the exchange rate in `USD_BRL_RATE`.

Replies to DMs and comments arrive through the Cloudflare inbox at any time.

To run without the dashboard: `npm run worker`. To run a single pass: `npm run worker:once`.

## 6b. Cold outreach (optional, off by default)

With `COLD_OUTREACH_ENABLED=true`, the system also looks for unknown profiles, reads them, scores them and sends
a first message through Chrome. This is the riskiest mode for the account; the social seller works without it.

- **Target:** people who already record videos talking about their own work, or are trying to. The profession is
  only a hint; what qualifies someone is having a recent public post, preferably Reels. A profile without a
  readable post is not approached: there is nothing to compliment and nothing to test.
- **Before sending, the system reads up to 3 of the person's posts** (caption and date) and **follows** the
  profile (only when sending for real; `FOLLOW_BEFORE_DM=true` in `.env`).
- **The message is honest from start to finish:** it opens by complimenting a real post (the AI has to point out
  which one, and the code checks), says who you are and why you're writing (in the words of
  `config/business.json › offer.founderStory`), asks for the test and the feedback, and makes it clear that a
  "this doesn't make sense for me" also helps. No link, no price, no promise. Written like someone typing on their
  phone, never like a company.
- **Three variants in the experiment** (full ask, short, peer-to-peer), measured by reply rate.
- **Pace:** start with 5 messages a day and go up slowly. The ceiling lives in two places: on the dashboard
  (`limits.override`, read on every send) and in `.env` (`MAX_DMS_PER_DAY`, `WARMUP_START_PER_DAY`,
  `WARMUP_STEP_PER_WEEK`). To change it, change both.

## 7. Test, in the right order

1. **Full simulation, no internet:** `npm run simulate`. Runs the whole flow with a fake Instagram, a fake AI and
   a fake API, and writes `data/simulation-report.md`. It's for seeing the path end to end.
2. **Rehearsal with the real Instagram:** with the Chrome from step 4 logged in and Meta set up, `npm run dev`.
   With the switches off, the system does everything and **publishes nothing**:
   - comments on your audience's posts stay in the log;
   - replies to your comments stay in the timeline, marked "Simulada" ("Simulated");
   - the welcome message is typed and deleted.

   Read everything on the dashboard ("Hoje" and "Conversas" ("Conversations")) and adjust `business.json` until
   you like it.
3. **Go live, only when you authorize it,** one switch at a time, restarting after changing `.env`:
   - `COMMENT_REPLIES_ENABLED=true`: replies to comments on your posts (official API);
   - `POST_COMMENTS_ENABLED=true`: comments on your audience's posts (Chrome);
   - `BROWSER_SEND_ENABLED=true` and, in the top bar, **"Ligar envio real"** ("Turn on real sending"): welcome
     messages and any message through Chrome.

   DM replies through the API go out as soon as Meta is set up.

## 8. Pause, resume and limits

- **"Pausar tudo"** ("Pause everything"): the red button in the top bar (or any Instagram alert, repeated error,
  AI budget or too many stop requests: the system pauses on its own and opens an exception saying why).
- **"Retomar tudo"** ("Resume everything"): the same button. Before that, check **"Precisa de você"**.
- **Limits**: the **"Ajustes"** ("Settings") tab. `.env` is the ceiling; on the dashboard you can only tighten
  (fewer messages per day, longer interval, shorter hours).
- **Do not contact**: the "Registro" ("Log") tab. Anyone who asks to stop is added automatically and never
  receives anything again, through any channel.

## 9. Backup and restore

- Automatic backup once a day in `backups/` (the last 30 are kept). To make one now: `npm run db:backup`.
- Restore: stop the dashboard and the worker (Ctrl+C), then
  ```bash
  npm run db:restore -- backups/prospector-<date>.db
  ```
  The current file is kept as `.before-restore`, so you can go back.

## 10. If the key leaks

1. OpenRouter: https://openrouter.ai/settings/keys → revoke the key, create another, update `.env`.
2. Meta: in the app, App settings › Basic › **reset the App Secret**; generate a new Page token; update `.env`.
3. Restart `npm run dev`. Leads, conversations and history stay in `data/prospector.db`; nothing is lost.
4. If the Instagram session may have been exposed, change the account password and log out of other devices.

## 11. What the dashboard shows

- **"Hoje"** ("Today"): what the social seller did that day (comments, replies, welcome messages, who wrote in,
  links sent), who is waiting for you, the last 30 days, recent conversations and the day's comments.
- **"Conversas"** ("Conversations"): each person, by stage, with the timeline and the actions.
- **"Precisa de você"** ("Needs you"): one line per person waiting for a reply from you, and the system's alerts
  grouped together. The wait disappears on its own when someone replies.
- **"Custos"** ("Costs"): the month's AI spending in Brazilian reais and US dollars, by purpose.
- **"Ajustes"** ("Settings"): limits and integrations.
- **"Mais"** ("More"): the task queue, the log of everything (with the do-not-contact list) and the experiments.

The panel opens in the business's language (`icp.languages`) and switches with the **PT · EN · ES** picker at the top; in English the pages are Today, Conversations, Needs you, Costs, Settings and More.

Mark "Cadastrado" ("Signed up") and "Cliente ativo" ("Active customer") by hand on the lead when you know: the App
Store doesn't say who installed from a DM, and those two numbers are what tell you whether prospecting pays for
itself.

## 12. Second instance: another product, same code

The system knows nothing about any product: everything about a business lives in `config/business.json`
(company, offer, the writer's story, positioning, verified facts, audience, hashtags, links per niche and
WhatsApp), in `.env` (keys, Meta token, account, ports) and in the folders git ignores (`.chrome-profile/`,
`data/`). To prospect for another product, **you clone the same repository into another folder** and fill in
those three things. Code fixes go to the repository and reach both copies with `git pull`; each copy restarts its
own worker.

**What keeps the instances apart on the same machine:**

| | 1st instance | 2nd instance |
|---|---|---|
| Folder | `~/prospector` | `~/outro-produto/prospector` |
| Dedicated Chrome | port 9222 | `CHROME_DEBUG_PORT=9223 scripts/chrome-debug.sh` (its own profile) |
| Dashboard | 3100 | `PANEL_PORT=3101` in `.env` |
| Inbox | Worker `<produto-1>-inbox` | `npx wrangler deploy --name <produto-2>-inbox` + its own secrets |
| Meta app | product 1's app | its own app, in company 2's portfolio |
| OpenRouter key | one per product, with its own limit | same |

**How the second instance was set up (recipe for the next product):**

1. Clone, `npm install`, `.env` from `.env.example` with the new ports and the new Worker URL.
2. Dedicated Chrome on the new port; the person logs in to the product's Instagram there. **The window must be
   desktop width**: at 744 px Instagram serves the mobile layout and the message box isn't where the worker looks
   for it (the script now opens at 1440 px).
3. Inbox Worker published under another name; `VERIFY_TOKEN` and `RELAY_TOKEN` generated; `APP_SECRET` after the
   Meta app.
4. On Meta for Developers: a new app (Instagram use case) **in the company's portfolio** (already with business
   and access verification); "Add all required permissions"; webhook with the Worker URL and the verify token
   (Meta subscribes all fields; `messages` and `comments` are the ones that matter); the Instagram account as an **Instagram Tester** (the
   invitation is accepted on Instagram, in Settings › Apps and websites, through the dedicated Chrome); business
   login with the redirect URL `…workers.dev/oauth`; the app listing (1024 icon, policy, terms, data deletion,
   category) and **Publish**. If Meta says the privacy policy URL is invalid, check it in the Sharing Debugger: a
   site may return 429 to its crawler; "Scrape Again" fixes it.
5. **The token with no password at all:** the authorization URL (`instagram.com/oauth/authorize?client_id=<Instagram
   app id>&redirect_uri=…/oauth&response_type=code&scope=instagram_business_basic,instagram_business_manage_messages,instagram_business_manage_comments`)
   opened in the dedicated Chrome (already logged in), "Allow", the `code` read from the return URL, exchanged at
   `api.instagram.com/oauth/access_token` and then at `graph.instagram.com/access_token?grant_type=ig_exchange_token`
   (60 days; renew with `refresh_access_token` beforehand). `POST /me/subscribed_apps?subscribed_fields=messages`.
   The account id for `.env` is the `user_id` from `/me?fields=id,user_id,username`.
6. A new OpenRouter key, `business.json` filled in (from the landing page and what you can prove), `npm run dev`,
   simulation, and only then real sending.

## 13. History and status

What happened in each business's pilot (dates, quota decisions, conversations, Instagram lessons) goes into a
journal `docs/piloto-AAAA-MM.md` (year and month) **on the business's machine, outside git**: it has customer
names and conversations. This manual describes the system, not an operator. Lessons that apply to everyone become
code, tests and comments.

## 14. Other networks (planned, not built)

The system was designed with the network isolated in one layer. Generic (and usable for any network): the
database and the lead states, the job queue, the AI that writes and leads the conversation, the claims checker,
the approach experiments, the single follow-up, the circuit breakers, the quota and the pace, the dashboard.
Instagram-specific: the browser implementation (finding profiles, reading a profile, sending the first message,
detecting restrictions), the continuation through Meta's API, and scoring by Reels and followers.

**For LinkedIn** you would need: (1) a new browser adapter (search by job title, industry and keyword; reading
the headline, "about" and activity; detecting restrictions); (2) first contact in two steps —
**connection request → acceptance → message** — with two more states in the funnel, keeping in mind that the
invitation note has 300 characters and, on free accounts, only a few per month can include a note; (3) reading
replies through the browser as well, scanning the inbox every few minutes, because LinkedIn has no open messaging
API; (4) scoring by job title, industry, company size and recent activity, in a per-network audience block in
`business.json`; (5) conservative limits: 15 to 20 invitations a day, 100 a week — the account is your personal
profile, and LinkedIn restricts faster than Instagram. Effort: two or three days of code once the Instagram flow
is approved, plus a week in simulation to calibrate the interface selectors.

**The others:**

| Network | First contact | Reply | Note |
|---|---|---|---|
| Facebook (Pages) | message from the Page, official Messenger API | official API | the closest to what exists; same Meta app |
| LinkedIn | browser (invitation + message) | browser | the riskiest for the account |
| TikTok | browser | browser | no DM API |
| X | paid DM API | API | cold DM outreach yields little |
| WhatsApp | not suited to cold outreach: the API requires opt-in and approved templates | | good as a destination, not as a source |

Recommended order when the time comes: Facebook first (cheap, same API), LinkedIn after.

## 15. Run as a macOS service (no terminal)

The dashboard, the worker and the dedicated Chrome die with the terminal tab that opened them, and a Mac restart
brings all three down. On macOS, register them as login agents, once per instance:

```bash
scripts/launchd/install.sh minhaempresa
```

This creates three agents (`br.prospector.<name>.chrome`, `.panel`, `.worker`) in `~/Library/LaunchAgents`,
which start at login and come back on their own if they crash; the worker waits for Chrome to respond before
starting. Logs go to `logs/launchd-*.log` in the instance's folder. To stop one of them by hand,
`launchctl bootout gui/$(id -u)/br.prospector.<name>.<service>`; to remove everything,
`scripts/launchd/install.sh <name> remove`. After registering, don't open the worker or the dashboard from the
terminal: there would be two processes on the same Chrome (see the ghost worker case in the journal). Closing the
dedicated Chrome window makes it reopen within seconds; to really close it, stop the agent.

## 16. Reply timing is human

Nobody answers a DM in seconds. The reply to someone who writes in waits a random time between
`REPLY_DELAY_MIN_SECONDS` and `REPLY_DELAY_MAX_SECONDS` (90 s to 7 min, in `.env`), plus the time to "type" the
text (about 0.12 seconds per letter, up to 2 min). If the person writes again before the reply goes out, the old
reply is canceled and the new message is answered together with the previous one. The follow-up and the first DM
don't change.

## 17. Three approach settings that live in `config/business.json`

- **What the opening compliment looks at** (`offer.complimentFocus`): `"post"` (the default) forces the message
  to compliment a real post from the list and rejects one that doesn't mention any; `"profile"` compliments the
  profile as a whole (what the person does, for whom, the consistency of showing up on video) and says that the
  writer understands how hard it is to create content without a team, before offering the product. Use
  `"profile"` when the detail of a single post doesn't connect with what comes next.
- **Which languages leads post in** (`icp.languages`, default `["pt-BR"]`): with `["pt-BR", "en"]` a profile in
  English qualifies, the opening and the replies go out in English for that profile (the code reads the language
  of the bio and the captions) and the claims checker reads promises in English too. Put in the store link
  without a country (`https://apps.apple.com/app/id…`) and the prices in both currencies in the verified claims.
  (A business that works only in English can use `["en"]`.)
- **Who is outside the audience, in words** (`icp.excludeTerms`, empty by default): terms that, in the name, bio
  or category, take the profile out of the queue ("clinic", "real estate", "phone"). And
  `icp.requireKeyword: true` requires at least one keyword from the ideal profile to appear in the profile: this
  is for a business whose audience is defined by industry (accountants, software houses), not by behavior (people
  who record video).
- **Competitors are never leads** (`icp.competitorTerms`: what the competitor sells, in the words of a bio): the
  code blocks, by bio, name, category and link, anyone who presents themselves as a product (teleprompter app, AI
  script or caption tool, video creation tool), and not by what the person says in captions: a creator who
  mentions which app she uses is still a lead.

### Discovery through comments on viral videos

Every hashtag or keyword search is a grid of posts. The browser already visited each post to find the author;
now it also reads how many comments it has. A post with `VIRAL_MIN_COMMENTS` comments or more (30, in `.env`) is
treated as viral: from the `VIRAL_POSTS_PER_QUERY` most-commented posts in the search (3), the browser reads who
commented (`COMMENTERS_PER_VIRAL_POST` per post, 8) and records each author as a lead with the source `comments`,
the post link and the count. Someone who comments on a video about the topic has already shown interest; from
there they go through the same filters and the same queue as everyone else. With real sending on, the person's
comment gets a **like** at the moment it's read: that's the first touch, before the follow and the DM. The post's
author and your own account are left out. `VIRAL_POSTS_PER_QUERY=0` turns it off. You can also paste the link to
a post or reel directly into "Conversas" › "Adicionar ou buscar perfis agora" ("Add or search profiles now"), to
read the comments on a video you picked by hand.
