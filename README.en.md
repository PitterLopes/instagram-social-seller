[Português](./README.md) · **English** · [Español](./README.es.md)

# Social Seller — your Instagram salesperson, with AI

A system that runs on your computer and does the work of a social seller (and an SDR) on your business's
Instagram, in your tone of voice, 24 hours a day:

- **Attracts:** it leaves 10 comments a day (you choose how many) on recent posts where your audience hangs out:
  their profession, faith, family, money, ideas, even memes. Before writing, it **watches the video** (transcribes the
  speech and reads the screen) and comments on what was said, in a way that makes readers open your profile. It never
  sells there. If a post doesn't work, another one from the reserve takes its place.
- **Welcomes:** it replies to people who comment on your posts (in public and in a DM, with the link), and sends
  a welcome message to new followers.
- **Talks:** it answers DMs within minutes, understands photos, screenshots, audio and video, answers questions
  from your knowledge base (with the exact tutorial link), sends the purchase link at the right moment, asks
  people who won't buy for a referral, and carries each conversation through to the end.
- **Leaves no one waiting:** it rechecks the inbox every 10 minutes; if you took over a conversation and haven't
  replied in 2 hours, it replies for you; it alerts you on your Mac about what only you can decide.
- **Shows everything** on a dashboard (in Portuguese, English or Spanish): what it did today, who is waiting for you, every conversation, and how much
  the AI cost (in Brazilian reais and US dollars).

It was born at [Scriptroom](https://scriptroom.online), a teleprompter app, and **knows nothing about any
product**: everything about your business lives in two configuration files (`config/business.json` and
`config/knowledge.md`). The code is the same for any company.

## The easiest way: let an AI install it with you

You don't need to know how to code. Open [Claude Code](https://claude.com/claude-code) (or Codex) and paste:

> I want to install the social seller from this repository for my business: https://github.com/PitterLopes/instagram-social-seller

The [`CLAUDE.md`](./CLAUDE.md) file (and [`AGENTS.md`](./AGENTS.md), for Codex) teaches the AI to guide you
through everything as a conversation, one step at a time:

1. it asks about your business and reads your website;
2. it writes the configuration and the knowledge base, and **shows you the messages for your approval**;
3. it installs the system and creates the keys with you (without ever seeing or typing your password);
4. it opens the dedicated Chrome so you can log in to your business's Instagram;
5. it connects Meta's official API (for replies in DMs and comments);
6. it runs in **simulation**, shows you what the AI would write, and adjusts until you like it;
7. it only goes live when you say so, with few messages per day at first.

## What you need

- A **Mac** (recommended: the system runs as a service and starts on its own), Windows or Linux, with
  **Node.js 22** and **Google Chrome**.
- A **professional** Instagram account (Business or Creator) for your business.
- An account at [OpenRouter](https://openrouter.ai), which runs the AI: a few dollars a month.
- A developer account at [Meta for Developers](https://developers.facebook.com) and one at
  [Cloudflare](https://cloudflare.com), both free.

**About the risk:** replying in DMs and comments uses Meta's official API. Commenting on other people's posts and
sending welcome messages uses your Chrome, and browser automation goes against Instagram's terms: the account can
be restricted. The system works slowly, during business hours, with few comments per day, and stops on its own at
the first sign of a restriction.

## Step by step (for those who prefer to do it themselves)

The full manual is in **[SETUP.en.md](./SETUP.en.md)**. In short:

```bash
git clone https://github.com/PitterLopes/instagram-social-seller.git social-seller
cd social-seller
npm install
cp .env.example .env
cp config/business.example.json config/business.json
cp config/knowledge.example.md config/knowledge.md
```

Fill in the two files in `config/` (the system refuses to start while any `{{...}}` is left), put the OpenRouter
key in `.env`, open the dedicated Chrome (`scripts/chrome-debug.sh`), set up Meta (section 5 of SETUP) and run
`npm run dev`. The dashboard opens at http://localhost:3100, in simulation mode.

## The AIs it uses, and what they cost

Everything goes through [OpenRouter](https://openrouter.ai), with a single key and a monthly spending cap
(`OPENROUTER_MONTHLY_BUDGET_USD`, US$20 by default: when it is reached, the system pauses itself). Three models, each
doing what it does best:

| Model | What for | `.env` variable |
|---|---|---|
| DeepSeek V4 Pro | writing DM replies, comments and reminders | `OPENROUTER_MODEL` |
| DeepSeek V4.1 Flash | quickly understanding what the person meant | `OPENROUTER_MODEL_FAST` |
| Gemini 3.8 Flash | watching and transcribing videos, listening to audio, reading photos and screenshots | `OPENROUTER_MODEL_MEDIA` |

**Real cost**, measured at the first business using the system (November 2026). The volume: 10 comments a day on
audience posts, about 40 DM conversations a month, and every comment on its own posts answered.

| What the AI does | Cost per use | Per day | Per month |
|---|---|---|---|
| Talking in the DMs (understand, reply, follow up) | ~US$0.008 per reply | US$0.10 | US$2.90 |
| Answering comments on your posts | ~US$0.009 | US$0.02 | US$0.55 |
| Watching the post before commenting (transcribing the video) | ~US$0.004 | US$0.05 | US$1.40 |
| Writing the comment on audience posts | ~US$0.0015 | US$0.02 | US$0.60 |
| Seeing photos, audio and video sent in the DMs | ~US$0.001 | under US$0.01 | US$0.06 |
| **Total** | | **~US$0.18** | **~US$5.50** |

Cost grows with the number of conversations: twice the conversations, close to twice the first line. The panel shows
the month's spend in reais and dollars, by purpose, on the "Custos" ("Costs") page.

## What protects your account and your customers

- **No making things up:** prices, timelines and features only go out if they are on the list of what you have
  proven; a checker blocks everything else before sending.
- **Human pace:** few comments per day, spaced out, during business hours; pauses between pages.
- **Circuit breakers:** repeated failures, "stop" requests or any sign of an Instagram restriction stop
  everything.
- **Respect:** anyone who says "no" never receives anything again; no one gets the same first message twice; your
  personal conversations stay with you.
- **You in control:** one button pauses everything; real sending has two switches; what only you can decide
  (refunds, partnerships) waits for you.

## For developers

Next.js + React, TypeScript, SQLite (Drizzle), Playwright over the dedicated Chrome (CDP), OpenRouter, the
Instagram API (Graph) and a Cloudflare Worker for the webhooks. `npm run check` runs lint, types, tests and build;
`npm run simulate` runs the whole flow with a fake Instagram, AI and API. Architecture in
[docs/architecture.md](./docs/architecture.md).

## License and responsibility

Use at your own risk, with your own account and your own keys. The system is honest by design (it says who it
is, doesn't make things up, accepts a "no"), but you are the one who signs every message.
