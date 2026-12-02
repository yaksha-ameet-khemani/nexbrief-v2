# NexBrief-v2 — The Complete Story

*A detailed walkthrough of what this project is, why every technology in it was chosen, how the pieces fit together, and the real problems we ran into while building it. Written so that someone with little to no experience in web development or cloud infrastructure can read it top to bottom and actually understand — not just copy — what happened here.*

Last updated: 2026-09-03

---

## Table of Contents

1. [What This Project Is](#1-what-this-project-is)
2. [The Origin Story: NexBrief v1](#2-the-origin-story-nexbrief-v1)
3. [The Big Question: Can This Just Be React?](#3-the-big-question-can-this-just-be-react)
4. [The Architecture We Landed On](#4-the-architecture-we-landed-on)
5. [Every Technology Used — What It Is and Why We Used It](#5-every-technology-used--what-it-is-and-why-we-used-it)
6. [How Data Actually Flows Through the System](#6-how-data-actually-flows-through-the-system)
7. [Key Design Decisions and the Reasoning Behind Them](#7-key-design-decisions-and-the-reasoning-behind-them)
8. [Real Problems We Hit and How We Solved Them](#8-real-problems-we-hit-and-how-we-solved-them)
9. [Glossary — Terms Explained Simply](#9-glossary--terms-explained-simply)
10. [What a Beginner Can Learn From This Project](#10-what-a-beginner-can-learn-from-this-project)
11. [Quick Reference](#11-quick-reference)

---

## 1. What This Project Is

NexBrief is a personal news aggregator. It automatically pulls the latest articles from six news sources (cricket, general news, automobiles, and technology — one of the general-news sources, BBC Urdu, is in Urdu and gets machine-translated to English before the site ever shows it), reads the full article, uses an AI model to write a short summary of it, and generates ready-to-click "search this topic elsewhere" links (Google News, Cricbuzz, TechCrunch, etc. depending on the topic). The user opens one website and gets a digest of news across multiple beats, pre-summarized, without having to visit six different news sites.

**This document describes `NexBrief-v2`** — a from-scratch rebuild of an earlier version of this same idea (`NexBrief`, the original), redesigned specifically to be:

- **Free to host**, indefinitely, with no credit card required.
- **Database-free** — no server process to keep alive, no database to back up or pay for.
- **Fully automatic** — content refreshes on its own every hour, with nobody needing to visit the site or run anything manually.
- **Still a "real" React project** to build and deploy, which was one of the user's original goals.

---

## 2. The Origin Story: NexBrief v1

The original `NexBrief` (still sitting untouched in the sibling `NexBrief/` folder, in case anyone wants to look back at it) was built as a traditional web application:

- **Backend**: Java, Spring Boot framework, running as a long-lived server process.
- **Database**: PostgreSQL, storing every article ever fetched.
- **Scheduler**: Spring's `@Scheduled` annotation, which fires a function every hour *as long as the server process is running*.
- **Frontend**: React + TypeScript + Tailwind CSS, calling the Spring Boot backend over a REST API.

This worked, but it has a fundamental hosting problem: **a Spring Boot server has to be running 24/7** for the hourly scheduler to fire, and Postgres has to be running 24/7 to hold the data. Free hosting for an always-on server + database combination is either non-existent or comes with meaningful strings attached (sleep-after-inactivity, very limited free hours, etc.). The user's goal — "I want this free and easy to host forever" — was fundamentally in tension with "always-on server + database."

That tension is the entire reason `NexBrief-v2` exists.

---

## 3. The Big Question: Can This Just Be React?

The user's first instinct was: *what if I just built this in React, with no backend at all — a plain static website?* Static websites (just HTML/CSS/JS files, no server-side code) are trivially free to host anywhere (GitHub Pages, Cloudflare Pages, Netlify, Vercel, etc.), so this seemed like the simplest possible answer.

It turns out this **doesn't work**, for three specific, technical reasons — and understanding *why* is genuinely useful, because these three problems show up constantly in real-world web development.

### 3.1 CORS blocks a browser from fetching most other websites' data

**CORS** stands for **Cross-Origin Resource Sharing**. It's a security rule built into every web browser: a webpage running on `your-site.com` is *not allowed* to make a network request (via `fetch()` or similar) to `some-other-site.com` **unless** `some-other-site.com` explicitly says "yes, I allow requests from other websites" via special HTTP response headers.

This exists to protect users — without it, any website you visit could silently make requests to your bank's website using your logged-in session, read the response, and steal your data. Browsers block this by default.

The problem: NexBrief needs to (a) fetch RSS feeds from BBC, ESPNCricinfo, etc., and (b) fetch the full HTML of individual news articles to scrape the article text. Almost none of these sites configure their servers to allow arbitrary websites to fetch their content via browser JavaScript. If we tried to do this directly from React running in the user's browser, the browser would simply block the request and throw a CORS error — no amount of clever code on our side can bypass this, because the restriction is enforced by the *browser*, not by us.

**The fix**: this kind of fetching has to happen from a *server* (or something server-like), because CORS is a browser-only restriction — a server doesn't have a browser's CORS rules and can freely make outbound HTTP requests to anywhere.

### 3.2 The AI API key can't live in the browser

To generate AI summaries, we call Groq's API, which requires a secret API key sent with every request. If that key lived inside the React code running in the user's browser, **anyone** who opened their browser's developer tools (a completely standard, built-in browser feature — no hacking required) could see the key in plain text, copy it, and use it themselves — running up the account's usage/costs and quota with none of it belonging to legitimate use.

**The fix**: the API key must live somewhere that never gets sent to the browser — i.e., on a server, which keeps it secret and only sends back the *result* (the summary text) to the browser, never the key itself.

### 3.3 A static website can't run anything on a timer

The original design relies on something happening automatically every hour, *whether or not anyone is visiting the site at that moment*. A plain static website is just files sitting on a server waiting to be requested — there's no running process, so there's nothing to "wake up" once an hour and go fetch new articles. The only thing that can trigger code to run is a person's browser loading the page.

**The fix**: something needs to run on a schedule, independent of whether anyone's browser is open — which again requires *some* form of server-side execution, even if it's a very lightweight one.

### 3.4 The conclusion

All three problems point to the same fix: **some code needs to run outside the browser** — but that doesn't mean we need a traditional always-on server. This is exactly the gap that **serverless computing** fills, which leads to the architecture below.

---

## 4. The Architecture We Landed On

Instead of "no backend at all," the actual design is: **keep the React frontend, replace the traditional always-on Spring Boot server with a serverless function that only exists when it's actually doing something.**

```
┌─────────────────────────────────────────────────────────────┐
│  Cloudflare Cron Trigger (fires automatically every hour)     │
└───────────────────────────┬─────────────────────────────────┘
                             │ wakes up
                             ▼
┌─────────────────────────────────────────────────────────────┐
│  nexbrief-worker (Cloudflare Worker — serverless function)    │
│  1. Fetch RSS feeds (6 news sources)                          │
│  2. (BBC Urdu only) Translate title/description to English    │
│  3. Scrape full article text from each article's own page     │
│  4. (BBC Urdu only) Translate the scraped content too         │
│  5. Ask Groq's AI to summarize each article (in English)       │
│  6. Ask Groq's AI for a short search query + build search links│
│  7. Save everything into a single shared cache                │
└───────────────────────────┬─────────────────────────────────┘
                             │ writes to
                             ▼
┌─────────────────────────────────────────────────────────────┐
│  Cloudflare KV (a simple, fast key-value cache — not a real    │
│  database, no rows/tables/queries, just "store this JSON blob  │
│  under this name, read it back later")                        │
└───────────────────────────▲─────────────────────────────────┘
                             │ reads from (whenever anyone visits)
┌─────────────────────────────────────────────────────────────┐
│  nexbrief-worker's read API (same Worker, different job:      │
│  answer "give me the articles" requests instantly)            │
└───────────────────────────▲─────────────────────────────────┘
                             │ HTTP requests
┌─────────────────────────────────────────────────────────────┐
│  nexbrief-web (React frontend, static files)                  │
│  Hosted by Cloudflare, served to whoever visits the site       │
└─────────────────────────────────────────────────────────────┘
```

### 4.1 Why "serverless" solves this without breaking the "free and easy" goal

A **serverless function** (Cloudflare calls theirs a "Worker") is code that only actually runs — and only costs anything — while it's executing. Between runs, nothing is "on"; there's no idle server burning electricity and money 24/7 waiting for a request. Cloudflare's free plan gives a generous number of these executions per day for free, which is more than enough for "run once an hour" (24 times a day) plus however many times people visit the website to read articles.

This is the piece that makes "free hosting" and "hourly automatic refresh" compatible with each other, which a plain static site alone could never do.

### 4.2 Why Cloudflare specifically (and not another serverless provider)

Several companies offer free serverless hosting (Vercel, Netlify, AWS Lambda, Cloudflare, and others). We specifically picked **Cloudflare Workers**, for one very concrete reason discovered during planning: **Vercel's free ("Hobby") plan restricts scheduled/cron jobs to running at most once per day.** Since the whole point was hourly refreshes, that ruled Vercel out for the free tier. Cloudflare Workers' free plan supports cron jobs running as often as needed (down to once a minute, if you wanted), with no such restriction — which made it the correct fit for what we actually needed.

### 4.3 Why a key-value cache (KV) instead of a real database

A traditional database (like Postgres, which the original v1 used) is built for complex querying, relationships between data, and guarantees about consistency — powerful, but it's also a separate running service that needs to be paid for, backed up, and maintained. For this project, none of that complexity is actually needed: we just need to store "here's the current list of articles" as one blob of data, and read it back. That's exactly what a key-value store is for — think of it like a single giant labeled box: you put data in under a label ("articles"), and later ask for whatever's under that label. Cloudflare KV does exactly this, is free at this scale, and requires zero maintenance.

---

## 5. Every Technology Used — What It Is and Why We Used It

This section goes through *every* tool, platform, or technology involved in this project, explaining what each one is (assuming no prior knowledge) and specifically why it was the right choice here.

### 5.1 Cloudflare Workers

**What it is**: A platform for running small pieces of server-side JavaScript/TypeScript code "at the edge" — meaning the code runs on servers Cloudflare operates all around the world, so it executes physically close to whoever's making the request. It's Cloudflare's version of "serverless functions."

**Why we used it**: It's the piece that solves all three problems in [Section 3](#3-the-big-question-can-this-just-be-react) — it can make outbound network requests without any CORS restriction (CORS is a *browser* rule, and this isn't a browser), it can keep secrets (like the Groq API key) safely on the server side, and it supports being triggered on a schedule (see Cron Triggers, below). Free tier is generous, no credit card required.

### 5.2 Cloudflare Workers KV

**What it is**: A simple key-value storage service that Workers can read from and write to. "Key-value" means data is stored as pairs — a name (key) and whatever data you want (value) — with no query language, no tables, no relationships. You ask for a key, you get back whatever was stored there.

**Why we used it**: It's the simplest possible way to persist data between one hourly Worker run and the next, without running an actual database. The entire article list is stored as one JSON blob under a single key called `"articles"`. Cheap, free at this scale, zero setup or maintenance.

### 5.3 Cloudflare Cron Triggers

**What it is**: A scheduling feature built into Cloudflare Workers — you specify a schedule (using "cron syntax," a standard way of writing "run this at these times" used across many systems, e.g. `0 * * * *` means "at minute 0 of every hour") and Cloudflare automatically invokes your Worker's code at those times, with no server needed to keep the clock running.

**Why we used it**: This is what makes the pipeline run automatically every hour without anyone visiting the site or manually triggering anything — directly solving the "static sites can't run on a timer" problem from Section 3.3.

### 5.4 Cloudflare Workers Builds (the modern "Pages" equivalent)

**What it is**: Cloudflare's system for automatically building and deploying a website whenever you push new code to a connected GitHub repository. Historically this was a separate product called "Cloudflare Pages"; Cloudflare has been unifying it with their general Workers platform, so what you see in the dashboard today deploys the frontend as a special kind of Worker that just serves static files (see the "Real Problems" section below for the confusion this caused).

**Why we used it**: It's free, and it means the frontend redeploys itself automatically every time we push a code change to GitHub — no manual "upload the new version" step, ever.

### 5.5 Wrangler

**What it is**: Cloudflare's official command-line tool for developing, testing, and deploying Workers. It's how you log into your Cloudflare account from the terminal, create KV namespaces, set secrets, run a Worker locally for testing, and push it live.

**Why we used it**: It's the standard, official way to work with Cloudflare Workers — used both by a human typing commands and by our automated GitHub Action (see below).

### 5.6 Node.js and npm

**What it is**: Node.js is a JavaScript runtime that lets JavaScript run outside a web browser (e.g., directly on your computer, or on a server) — normally JavaScript only runs inside browsers. npm ("Node Package Manager") is the tool that comes with Node.js for installing other people's published code libraries ("packages") into your project, and for running project-defined scripts (like "build this project" or "start the dev server").

**Why we used it**: Virtually all modern JavaScript/TypeScript tooling (React, Vite, Wrangler, TypeScript itself) is built on Node.js and distributed via npm. It's the standard foundation for this kind of project.

### 5.7 TypeScript

**What it is**: A superset of JavaScript that adds optional *type checking* — meaning you can declare "this variable is always a string" or "this function always returns a number," and a tool checks your entire codebase for mismatches *before* the code ever runs, catching a whole category of bugs early.

**Why we used it**: Both the original project and this rebuild use TypeScript throughout (frontend and the Worker backend) specifically because it catches mistakes at build time rather than as a live bug a user encounters — e.g., if a function expects an `Article` object with a `title` field and you accidentally pass something without one, TypeScript flags it immediately in your editor rather than crashing silently for a real user later.

### 5.8 React

**What it is**: A JavaScript library (from Meta/Facebook) for building user interfaces out of reusable, self-contained pieces called "components." Instead of manually writing code to update the webpage every time data changes, you describe what the UI should look like *for a given set of data*, and React handles updating the actual page efficiently when that data changes.

**Why we used it**: It was already the frontend technology chosen for the original NexBrief, the user is building this specifically as a React learning/portfolio project, and it's an extremely widely-used, well-supported choice for building interactive websites.

### 5.9 Vite

**What it is**: A modern build tool for frontend web projects. During development, it serves your code instantly with near-zero delay when you save a file (via a technique called Hot Module Replacement); when you're ready to publish, it bundles and optimizes all your code into a small set of efficient files browsers can load quickly.

**Why we used it**: It's the standard, fast, low-friction way to develop and build a React + TypeScript project today, and (again) matches what the original project already used.

### 5.10 Tailwind CSS

**What it is**: A CSS framework built around small, single-purpose utility classes (e.g. `text-sm`, `bg-gray-900`, `rounded-xl`) that you combine directly in your HTML/JSX to style things, instead of writing separate custom CSS files with your own class names for every element.

**Why we used it**: Fast to build and adjust UI with (no context-switching between a JS file and a separate CSS file), and — again — it's what the original frontend already used, so the visual design carried over directly.

### 5.11 Axios

**What it is**: A small, popular JavaScript library that makes it easier to send HTTP requests (like "fetch this data from that API") from either a browser or Node.js, compared to using the browser's built-in, lower-level `fetch()` API directly.

**Why we used it**: Simple ergonomics for calling our own backend API from the React frontend (e.g., automatically turning query parameters into a proper URL, parsing JSON responses).

### 5.12 fast-xml-parser

**What it is**: A small npm package for parsing XML text into a JavaScript object you can easily read from.

**Why we used it**: RSS feeds (the format news sites publish their latest articles in) are written in XML. The original Java backend used a Java-specific library for this (Rome); since our Worker runs JavaScript/TypeScript instead, we needed an equivalent, and `fast-xml-parser` is a lightweight, dependency-free option that works correctly inside Cloudflare's Worker environment (which is not quite the same as a full Node.js environment, so not every npm package works here — this one does).

### 5.13 HTMLRewriter

**What it is**: A tool built directly into the Cloudflare Workers platform (not an npm package) for reading and transforming HTML as it streams through — you tell it "find elements matching this CSS selector" and it hands you the matching text/content.

**Why we used it**: To get a full, well-written AI summary, we need the *entire* article text, not just the short blurb RSS feeds provide. That means fetching each article's own webpage and pulling out just the article body from all the surrounding menus/ads/navigation. The original Java backend used a library called Jsoup for this; HTMLRewriter is Cloudflare's native equivalent, purpose-built to run efficiently inside a Worker.

### 5.14 RSS / Atom feeds

**What it is**: A long-standing, standardized web format (XML-based) that news sites and blogs publish, listing their most recent articles with a title, short description, publish date, and a link — specifically designed for other software to consume automatically (as opposed to a regular webpage, meant for humans reading in a browser).

**Why we used it**: It's the standard, official way to get a live feed of "what's new" from a news site without having to scrape the entire homepage — every source used (ESPNCricinfo, Dainik Bhaskar, Gadgets360, BBC, BBC Urdu) publishes one.

**The one exception — Autocar India**: in late 2026 Autocar India switched off its RSS feed (the address now answers "410 Gone", meaning "removed on purpose"). For a while NexBrief just quietly showed no car news. It now reads Autocar India's **news sitemap** instead — a similar machine-readable list the site keeps for Google News, with each story's link, title, date and picture (but no short description). To stop a dead feed going unnoticed again, the `/status` page now shows a red **"Feed failing"** label on any source whose feed couldn't be fetched 3 hours in a row.

### 5.15 Groq (the AI API)

**What it is**: A company providing very fast API access to run large language models (LLMs) — the same category of AI model behind tools like ChatGPT — with an interface compatible with OpenAI's own API format. You send it text and instructions ("summarize this in 3-4 sentences"), and it sends back generated text.

**Why we used it**: It's what turns the raw scraped article text into a short, readable summary, and separately, into a short "search query" used to build the "search this elsewhere" links. This project originally used the `llama-3.3-70b-versatile` model via Groq (carried over from the first version of the project). Groq retired that model in August 2026 — every call started returning HTTP 404, which silently froze the whole pipeline for ~16 days (see [Section 8.13](#813-a-retired-ai-model-silently-froze-the-entire-pipeline-for-two-weeks)) — so it was switched to `openai/gpt-oss-120b`, Groq's own recommended replacement, still on the free tier.

### 5.16 Cloudflare Workers AI

**What it is**: Cloudflare's own hosted AI inference platform — similar in spirit to Groq (send it input, get back a model's output), but running different models and billed/rate-limited completely separately from Groq. It's accessed from inside a Worker via a binding (declared in `wrangler.toml`'s `[ai]` block) rather than an API key.

**Why we used it**: BBC Urdu's articles arrive in Urdu, and the whole site is meant to read in English. Rather than adding a second Groq-based translation step (which would compete with summarization for Groq's already-tight rate limit — see [Section 7.4](#74-pacing-ai-calls-to-avoid-hitting-the-rate-limit-early) and [8.11](#811-disabling-a-source-didnt-fix-the-backlog-because-the-real-bottleneck-was-somewhere-else)), we used Workers AI's translation model (`@cf/meta/m2m100-1.2b`) instead — a genuinely separate free-tier quota on the same Cloudflare account, so translating BBC Urdu never eats into the budget available for summarizing every other source.

### 5.17 Git and GitHub

**What it is**: Git is a *version control system* — software that tracks every change ever made to a project's files, letting you see history, undo mistakes, and collaborate without overwriting each other's work. GitHub is a website that hosts Git projects ("repositories") online, adds collaboration features (pull requests, issues), and — critically for this project — can trigger automated actions (like a deployment) whenever code is pushed.

**Why we used it**: Beyond just version-controlling the code (valuable on its own), pushing code to GitHub is the trigger that makes both the frontend and the Worker redeploy automatically — see GitHub Actions and Cloudflare Workers Builds above/below.

### 5.18 GitHub Actions

**What it is**: GitHub's built-in automation system — you write a "workflow" file describing a sequence of steps to run automatically in response to an event (like "code was pushed to the main branch"), and GitHub runs those steps on a temporary virtual machine it spins up for you.

**Why we used it**: The frontend auto-deploys via Cloudflare's own Git integration, but the Worker backend doesn't have that built in the same way — so we wrote a small GitHub Actions workflow (`.github/workflows/deploy-worker.yml`) that automatically runs `wrangler deploy` whenever Worker code changes get pushed, so both halves of the project redeploy themselves without any manual step.

### 5.19 GitHub Personal Access Tokens (PATs)

**What it is**: A long random string that acts like a password specifically scoped to let a tool (like the `git` command line, or an automated script) act on your behalf on GitHub, without using your actual account password (GitHub no longer accepts real passwords for this kind of access at all). You choose exactly what permissions ("scopes") the token grants — e.g., just read/write access to repositories, or also permission to manage GitHub Actions workflow files.

**Why we used it**: Needed so that `git push` from the command line could authenticate as the user without them re-entering a password (which GitHub doesn't even support for this anymore) — and specifically needed the `workflow` scope in addition to the basic `repo` scope, because pushing changes to a `.github/workflows/` file requires that extra explicit permission (a deliberate GitHub safety measure, since workflow files can run arbitrary automated code).

### 5.20 Cloudflare API Tokens

**What it is**: Similar concept to a GitHub PAT, but for authenticating *into Cloudflare's* API instead — a scoped credential that lets an external tool (in this case, the GitHub Action) deploy things to a Cloudflare account without needing the actual account login/password.

**Why we used it**: The GitHub Action needs to be able to run `wrangler deploy` on Cloudflare's behalf, without a human sitting there typing a password — this token is what lets it authenticate automatically and securely.

---

## 6. How Data Actually Flows Through the System

Every hour (and also whenever manually triggered for testing), the Worker runs a pipeline with several phases, loosely inspired by the original Java backend's design (with phases added since — normalization, translation-repair, auto-pause — that the original never needed). Note the phase *numbers* reflect the order they were added to the design, **not** the order they run in: since 2026-09-03, Phase 1 (fetch RSS) deliberately runs first (see [Section 7.16](#716-fetch-the-feeds-before-any-ai-work-so-a-broken-ai-provider-cant-starve-the-whole-pipeline)):

1. **Phase 1 — Fetch RSS (runs first).** Pull the latest items from all 6 RSS feeds, skipping any article URL we've already seen before (so the same article never gets processed twice) and skipping any source that's manually disabled *or* throttled to zero for having too deep a backlog (see [Section 7.10](#710-a-per-source-circuit-breaker-not-just-a-manual-switch)). This happens *before* any AI calls so that a failing AI provider can never eat the run's limited network-request budget before the feeds are even fetched.
2. **Phase -2 — Repair half-translated articles.** Scan already-"English" BBC Urdu articles for fields that still contain native script (a translation that silently failed on an earlier run) and retry just those fields.
3. **Phase -1 — Normalize any leftover non-English articles.** Scan the *entire* stored article list (not just pending ones) for any BBC Urdu article that hasn't been translated to English yet — whether it's still awaiting a summary or was already summarized before this behavior existed — and translate it in place. This is what let the ~50 already-cached Urdu articles catch up to English without writing a separate one-off migration script.
4. **Phase 0 — Clear the backlog.** Check for any articles from a *previous* run that got scraped but never got an AI summary (usually because Groq's rate limit was hit mid-run last time), skipping any source that's currently manually disabled. Try to finish summarizing those first.
5. **Phase 2 — Scrape.** For each genuinely new article from Phase 1, fetch its actual webpage and extract the full article text using source-specific rules (different news sites structure their HTML differently, so each source has its own set of CSS selectors to try, with generic fallbacks if those don't match). BBC Urdu's title, description, and content get translated to English here, before anything else touches them.
6. **Phase 3 — Summarize.** Send the extracted text to Groq, asking for a short summary (in English, even for BBC Urdu, since by this point the content has already been translated); then send the title + summary to Groq again, asking for a short search phrase, which is used to build a set of ready-made search links (different link sets depending on whether the article is about cricket, cars, tech, or general news). If Groq is unavailable this run — rate-limited *or* rejecting the request with a 4xx (e.g. a retired model) — this falls to Cloudflare Workers AI instead, and anything that still comes back empty just stays pending for a later run's Phase 0.

Everything — new and old — gets merged together, trimmed to the last 5 days (so old articles eventually roll off), and written back to the single KV blob.

Separately, whenever a visitor loads the website, the Worker's *other* job (unrelated to the hourly schedule) is to instantly read that same KV blob, apply whatever filters the visitor asked for (a specific date, category, source, or keyword search), and hand back the matching articles as JSON — this read is fast and doesn't involve any RSS fetching, scraping, or AI calls at all, since all of that already happened ahead of time on the hourly schedule.

---

## 7. Key Design Decisions and the Reasoning Behind Them

### 7.1 One shared cache, not one cache per visitor

An earlier, simpler idea was: cache articles *in the visitor's own browser* for a day, so reopening the site the same day doesn't refetch anything. We deliberately moved away from this once it became clear the site might occasionally be shown to other people (a portfolio/demo use case) — a shared, server-side cache means the expensive work (scraping, AI calls) happens **once per hour, total**, no matter how many people visit, instead of once per hour *per visitor*. This is both cheaper (far fewer AI API calls) and safer (the AI API key never needs to touch a visitor's browser at all).

### 7.2 Search links are precomputed, not generated on click

In the original design, clicking "search the web" on an article triggered a live AI call at that moment to generate a search query, with a loading spinner while it waited. In this rebuild, that AI call happens once, during the hourly pipeline run, for every article — so by the time a visitor clicks the button, the links are already sitting there, ready instantly. This removed an entire API endpoint and a whole piece of loading-state logic from the frontend.

### 7.3 Articles show up immediately, even before their AI summary is ready

This was a deliberate fix made *after* noticing a real problem: Groq's free tier only allows a limited number of AI requests before temporarily refusing more (a "rate limit," explained in the Glossary). Originally, an article was completely hidden from the website until its AI summary finished — meaning if the rate limit was hit partway through processing 25 new articles, the unfinished ones were invisible, sometimes for over an hour, directly working against the user's whole goal of "I want to see all the news when I open the site." The fix: show every fetched article immediately, using the short RSS description as a stand-in ("Read Preview") until the real AI summary is ready, at which point it upgrades in place on the next hourly run ("Read Summary"). Real news is never hidden waiting on AI processing.

### 7.4 Pacing AI calls to avoid hitting the rate limit early

The original Java backend deliberately waited 2 seconds between each AI call, specifically to spread requests out and avoid triggering the rate limit prematurely. This detail was accidentally dropped during the rewrite, which we only discovered by testing against the live Groq API and watching it get rate-limited after roughly half the expected articles. Adding the same 2-second pacing back (see [Problem 8](#84-forgetting-to-pace-out-ai-requests)) meant each hourly run could get meaningfully further through its work before hitting the same ceiling.

### 7.5 A visible status page

Once the pipeline had several moving, sometimes-invisible parts (a backlog, a rate limit, a schedule), it became clear that "is everything working?" needed to be answerable at a glance rather than by reading server logs. The `/status` page exposes exactly that: how many articles exist, how many have real AI summaries vs. are still waiting (plus the actual titles of the pending ones, not just a count), when the pipeline last ran and whether it hit a rate limit, when it'll run next, and how much of Groq's quota is left (Groq helpfully includes this information in its API response headers, which we started capturing and displaying). It also auto-refreshes and live-ticks its own countdown/timestamps every second, rather than freezing at whatever it looked like the moment the page loaded — an early version didn't do this, and looked broken simply because it never updated itself (see [Problem 8.9](#89-a-background-task-was-silently-getting-killed-and-throwing-away-completed-work)).

### 7.6 Save progress incrementally, not all at once at the end

The pipeline originally only wrote its results to storage once, right at the very end of a run. This turned out to be a real bug, not just a stylistic choice — see [Problem 8.9](#89-a-background-task-was-silently-getting-killed-and-throwing-away-completed-work) for the full story. Now every single article is saved immediately after it's processed, in both the backlog-retry loop and the new-article loop. The cost is more individual write operations (still trivially within the free tier's limits at this project's scale); the benefit is that a run that gets interrupted for any reason keeps whatever work it actually finished, instead of losing everything back to the last checkpoint.

### 7.7 Show everything cached by default; the date picker is opt-in, not a default filter

The original design (ported faithfully from the Java backend) defaulted to showing only *today's* articles unless a filter was applied. In practice this made the site feel oddly empty, especially early in the day before the hourly cron had pulled much in — directly working against the whole point of caching several days of content. The fix, based on direct user feedback, was to stop defaulting to "today" at all: with no date picked, the site shows everything currently sitting in the 5-day KV retention window, and picking a date narrows it down as an explicit, opt-in choice rather than a hidden default. This also happened to force a cleanup of a real bug in how filters combined — see [Problem 8.10](#810-filters-that-were-supposed-to-work-together-were-silently-replacing-each-other).

### 7.8 Round-robin processing across sources, not strictly source-by-source

Both the backlog-retry loop and the new-article loop originally processed sources in a fixed order (all of ESPNCricinfo, then all of Dainik Bhaskar, and so on). Since a run rarely gets through every article it finds before hitting Groq's rate limit, whichever source came *last* in that fixed order could go entire runs without being reached at all if the earlier sources kept generating enough articles to consume the whole per-run budget first — this was caught directly with BBC Urdu (added last), which sat at just 1–2 total articles for hours despite its RSS feed clearly having fresh items every run. The fix: interleave one article from each source before moving to the next round, so every source gets an early turn regardless of where it sits in the source list.

A second, more subtle version of the same starvation bug showed up afterward: Phase 0 (backlog) hitting the rate limit caused the *entire* pipeline to return early, skipping Phase 1 (new-article discovery) for that whole run — not just deprioritizing it. A large pre-existing backlog kept tripping the rate limit run after run, which meant BBC Urdu's fast-moving feed never even got a *chance* to be fetched, because Phase 1 never ran at all while Phase 0 was still stuck. Fixed by always running Phase 1 regardless of Phase 0's outcome — new articles get scraped and saved as pending (skipping the Groq call if a rate limit is already known this run) rather than never being discovered in the first place.

### 7.9 BBC Urdu is translated *before* anything else happens to it, not after

The first version of BBC Urdu support let Groq summarize the article in Urdu, then made a separate call afterward (via Cloudflare Workers AI) to produce an English `titleEn`/`summaryEn` pair, shown behind an opt-in "Translate to English" toggle on the card. This meant native Urdu was still the *default* — visible immediately for any article still waiting on its AI summary, and only replaced by English if a visitor clicked the toggle.

Per explicit user feedback that no Urdu should appear on the site at all, even transiently, the pipeline was restructured so translation happens *first*: title, RSS description, and scraped article body are all translated to English immediately after fetch, before scraping even finishes and well before Groq is ever called. Groq then summarizes the already-English text directly, so the summary comes out in English natively — there's no native-language summary to translate afterward, and nothing for a toggle to switch back to, so the toggle was removed entirely. A small migration function (`normalizeTranslatedSources`, [Section 6](#6-how-data-actually-flows-through-the-system)'s Phase -1) sweeps the whole article store on every run for anything not yet marked English, so the ~50 articles already cached under the old design self-heal to English over a few runs without a dedicated backfill script.

### 7.10 A per-source circuit breaker, not just a manual switch

A large backlog on one source (BBC News, which had grown to roughly 60% pending) turned into a natural next question: could a source be temporarily paused? A manual enable/disable toggle was added first (an admin-secret-gated button per source on `/status`), and disabling BBC did freeze its backlog as intended — but a follow-up comparison a few hours later showed the *other* sources' pending percentages had gotten worse anyway, not better. The real bottleneck turned out to be Groq's per-minute token budget (small enough that a single long article's summarization call can exhaust it and trigger a 429), which no amount of picking-which-sources-compete-for-it was going to fix on its own — see [Problem 8.11](#811-disabling-a-source-didnt-fix-the-backlog-because-the-real-bottleneck-was-somewhere-else).

So a second, automatic mechanism was added on top of the manual toggle: any non-disabled source whose own pending count exceeds a threshold (5) automatically stops having new articles fetched for it, while Phase 0 keeps clearing its existing backlog exactly as normal — so it resumes fetching on its own, with no admin action needed, the moment that source's backlog drops back under the line. The manual toggle and the automatic one are deliberately independent and shown as distinct badges ("Paused" vs. "Auto-paused") on `/status`, since they answer different questions: "I've decided to turn this off" versus "the system decided this needs to cool down for a bit."

*(Superseded by 7.11 below — the hard on/off threshold described here was later replaced by a smoothly-tapering throttle, though the manual-vs-automatic distinction still holds.)*

### 7.11 A smooth fetch throttle instead of a hard on/off threshold

The threshold-based circuit breaker in 7.10 worked, but it's a blunt instrument: a source sits at full fetch speed right up until it crosses the line, then drops to zero all at once. It was replaced with a proportional version: each run, a source's fetch limit is computed as `MAX_ARTICLES_PER_SOURCE - currentPendingCount` (floored at zero) — so a source with a light backlog still gets close to its full fetch allowance, one that's getting backed up gets progressively less, and one that's over the limit gets none, all without a hard step-change. The single constant driving this is also now the same one the status page uses to decide whether to show a source as "auto-paused," which previously lived as two separately-tracked numbers that could in principle drift apart — a small consolidation, but one that removes a class of "the UI says X but the code does Y" bug before it could ever occur.

### 7.12 Two summarization lanes, so one rate limit doesn't stall everything

Even with the fetch throttle, Groq's free-tier rate limit is a *per-minute token budget*, not a per-source one — a single long article's summarization call can exhaust it, and once that happens, every other source's backlog also stalls until the next minute, regardless of how well-behaved any individual source's fetch rate is (this is also what 8.11 below is about). The fix: when Groq starts returning 429s partway through a run, the pipeline falls back to a second, independent AI provider — Cloudflare Workers AI — for the rest of that run's summarization work, rather than leaving those articles pending for a full hour. A shared flag (`groqState`) tracks Groq's availability for the whole run so both the backlog-clearing phase and the new-article phase agree on when to switch lanes, and every article records which lane actually summarized it (`summarizedBy: "groq" | "cloudflare"`), visible on the status page. In a live trial immediately after shipping this, Cloudflare ended up doing roughly three times Groq's volume during a stretch where Groq was frequently rate-limited — concrete evidence the fallback was pulling real weight, not just a theoretical safety net.

### 7.13 Translation accuracy needed a model with real-world knowledge, not just a language model

BBC Urdu's translate-before-everything design (7.9) initially used a *dedicated* neural machine translation model (`m2m100-1.2b`) — a model built specifically to translate text between languages, but with no broader knowledge of the world. This showed up as a real, visible problem: proper nouns it didn't recognize got translated as if they were ordinary words, phonetically or by best guess, producing headlines with garbled place and person names ("Strait of Hormuz" became "Horus," a cricketer's name came out as a completely different name). Swapping in a general-purpose *instruction-following* LLM (prompted specifically to preserve names and places) fixed the grammar and fluency problems entirely, but didn't fully fix the name accuracy — a language model can still confidently produce a wrong-but-plausible-sounding name instead of an obviously garbled one, which is arguably a harder failure mode to catch, not an easier one. The fix that actually resolved it was routing translation through the same large, more capable model already used for summarization (Groq's 70-billion-parameter model), which has enough real-world knowledge to recognize and correctly transliterate most proper nouns it encounters, with the smaller Cloudflare model only as a fallback when Groq itself is unavailable that run.

The broader lesson mirrored here: a smaller model purpose-built for a narrow task (translation) isn't automatically better at that task than a larger, more general model — when the task quietly depends on world knowledge (here, knowing that a particular string of Urdu characters is a specific person's name and not a common phrase), a bigger, more broadly-trained model can outperform a specialized one, and there's no way to know which effect dominates without actually comparing live output side by side.

### 7.14 Detecting a translation that silently didn't happen

A quieter bug sat underneath 7.13's fixes: both translation providers could occasionally hand back the *original* native-script text unchanged (or only partly translated) instead of raising an error, and the code that called them only checked "did I get a non-empty string back" — which a no-op failure satisfies just as well as a real translation does. Since a successful-looking call flipped `article.language` to `"en"` regardless, and the self-healing migration pass (7.9) only ever retries articles *not* already marked English, an article that failed silently this way became permanently stuck showing raw Urdu — invisible to the exact mechanism built to catch translation failures, because from that mechanism's point of view, it had already succeeded. The fix adds an actual verification step after each translation attempt: a simple check for whether the result still contains characters from the source script (Arabic-block characters for Urdu, Devanagari for Hindi) using Unicode character ranges — if it does, the translation is treated as failed regardless of what the API claimed, and a separate repair pass specifically re-scans already-"English" articles for this exact symptom and retries just the fields that are still broken.

**Lesson**: "the API call returned successfully" and "the API call did what I asked" are different claims, and conflating them is a recurring shape of bug across this whole project (see also 8.9's "the operation finished" vs. "the result was saved") — anywhere an external system can plausibly return a well-formed but semantically wrong answer, it's worth adding a real check on the *content* of the response, not just its shape or presence.

### 7.15 Matching a reference design by comparing actual computed styles, not eyeballing a screenshot

When asked to make the homepage's look closer to a reference template, the first temptation is to eyeball both screenshots side by side and guess at what's different ("the fonts seem off," "something about the spacing"). Instead, the reference site was opened directly in a browser and its actual rendered CSS was read back programmatically — exact font families, sizes, weights, colors, padding, and border values for the specific elements in question (the category tags, the nav links, the headline text) — and compared against the same measurements taken from the live NexBrief site. This turned a vague "make it look more like the template" into a short list of concrete, checkable deltas: the reference's category tag was a solid-filled rectangle with zero border-radius, not an outlined translucent pill; its two smaller headlines were set at the exact same font size as its main headline, not a noticeably smaller one; its secondary-story images ran edge-to-edge with padding only around the text, not padded uniformly on all sides. Each of those became a small, targeted code change instead of a round of guessing followed by "does this look righter now?"

**Lesson**: when the goal is to visually match something that already exists and is inspectable, reading its actual computed styles (via a browser's own rendering engine) is strictly more reliable than comparing screenshots by eye — it replaces subjective impressions with numbers that can be diffed directly.

### 7.16 Fetch the feeds before any AI work, so a broken AI provider can't starve the whole pipeline

For most of the project's life the pipeline ran its phases in the order they were invented: first the translation-repair and normalize passes (which make a lot of AI calls), then backlog clearing (more AI calls), and only then the actual fetch of new RSS items. That ordering hid a landmine. A Cloudflare Worker invocation is allowed only a limited number of outbound network requests (50 on the free plan), shared across *everything* the run does — AI calls and RSS fetches alike. As long as the AI calls succeeded quickly this was fine. But when every AI call started failing and retrying (see [Section 8.13](#813-a-retired-ai-model-silently-froze-the-entire-pipeline-for-two-weeks)), the early phases burned the entire request budget before the fetch step ran — so no new articles were ever discovered, for over two weeks, with no outward sign anything was wrong.

The fix was to reorder the pipeline so **fetching new RSS items happens first, before any AI work**. New articles are cheap to fetch, they're the one thing that genuinely can't be recovered later (a feed only lists its most recent items — miss them and they're gone), and everything downstream (scraping, summarizing) already tolerates being deferred to a later run. So even if the AI phases later exhaust the budget or time out, the day's news is already safely captured.

**Lesson**: when several pieces of work share one exhaustible budget and can't all be guaranteed to finish, do the irreplaceable, can't-be-retried-later work *first*. Ordering by "what breaks worst if it doesn't happen" beats ordering by "what was written first" or "what's logically upstream."

---

## 8. Real Problems We Hit and How We Solved Them

This section is deliberately honest about the messy, real parts of building this — the mistakes and dead ends are often the most useful part for someone learning.

### 8.1 GitHub's web "upload files" button silently drops hidden files

After pushing code the first time (or attempting to — see below), the user instead used GitHub's browser-based drag-and-drop upload feature. This silently skipped every "dotfile" (files starting with a `.`, like `.gitignore` and `.env.example`) because browser folder-upload dialogs commonly hide dotfiles by default, and it also picked up a `dist/` build-output folder that should never be committed at all. **Lesson**: browser-based file uploads and proper `git push` are not equivalent — always prefer the terminal `git` workflow for anything beyond a one-off single file, specifically because of this kind of silent, easy-to-miss data loss.

### 8.2 Vercel's free-tier cron limitation

Early in planning, Vercel was briefly considered for hosting, since it's a very popular, well-known platform. It was ruled out specifically because its free plan restricts scheduled functions to once per day — directly incompatible with the hourly-refresh requirement. **Lesson**: "free tier" doesn't mean equivalent capability across providers — always check the *specific* feature you need against each provider's specific free-tier limits, not just whether a free tier exists at all.

### 8.3 A GitHub Personal Access Token needs an extra scope to touch workflow files

The first attempt to push the GitHub Actions workflow file failed with a permissions error, specifically because GitHub requires the `workflow` scope (separate from the general `repo` scope) before a token is allowed to create or modify anything under `.github/workflows/` — a deliberate safety measure, since workflow files can execute arbitrary code on GitHub's infrastructure. **Lesson**: fine-grained permission scopes exist specifically to limit the blast radius of a leaked or misused credential — a token that can push code shouldn't automatically be able to define what automated jobs run, unless explicitly granted that.

### 8.4 Cloudflare's dashboard configured the frontend as a Worker deploy, not a plain static site

When first connecting the GitHub repo to Cloudflare for hosting, the dashboard's newer unified "Workers & Pages" flow set the project up with a `Deploy command: npx wrangler deploy` — which is meant for deploying actual server-side Worker code, not a plain static React build. The build failed outright, and then partially worked but deployed to the wrong URL, because Cloudflare's platform has been merging its "Pages" product into a more general "deploy anything via Workers" model, including static sites (served via a feature called "Workers Static Assets"). The fix required adding a small `wrangler.toml` file to the frontend project specifically telling it "this is a static site, serve the `dist` folder" via an `[assets]` configuration block. **Lesson**: cloud platforms evolve their UI and underlying models over time, sometimes making older written guides or assumptions (including ones from an AI's training data) outdated — when something doesn't behave as expected, read the actual error output carefully rather than assuming the first mental model was correct.

### 8.5 Environment variables set in the dashboard didn't affect the build

After fixing the above, the live site still didn't work — it turned out to be pointing at `localhost`, which obviously doesn't exist for other visitors. The Cloudflare dashboard has a "Variables and secrets" section that looked like the right place to set the backend's URL, but that section only controls *runtime* variables available to a deployed Worker while it's handling a live request — it has no effect on the separate *build* step (`npm run build`), which is when Vite actually reads environment variables and bakes them permanently into the generated JavaScript file. The reliable fix was committing a `.env.production` file directly into the frontend project, which Vite always reads automatically during any production build, regardless of dashboard configuration. **Lesson**: "environment variable" isn't one single concept — *when* and *where* a variable is read (build time vs. run time, browser vs. server) fundamentally changes what actually happens with it, and mixing these up is one of the most common real-world deployment bugs.

### 8.6 The deployed Worker's name didn't match what was configured

Cloudflare's CI system had already internally associated the project with the name `nexbrief-v2` (based on how it was first created), but the project's own `wrangler.toml` file said `name = "nexbrief-web"` — a mismatch that Cloudflare resolved automatically by overriding to its own expected name and printing a warning, resulting in the live URL being `nexbrief-v2.ameettechademy.workers.dev` rather than what might have been expected from reading the config file alone. Fixed by simply updating the config file to match reality. **Lesson**: when a system has multiple sources of truth for the same setting (a dashboard-side configuration vs. a config file in the repo), always double check which one is actually authoritative, especially after any change — don't assume the file you can see is the only thing in control.

### 8.7 Two real news websites block requests from Cloudflare's network

During testing, ESPNCricinfo and Gadgets360 both returned an outright `403 Forbidden` response specifically when the article-scraping request came from a Cloudflare Worker — even though the exact same URLs loaded completely normally from an ordinary computer's network connection. This is very likely deliberate bot-protection on those sites' end: Cloudflare's own IP address ranges are well-known and heavily used for exactly this kind of automated scraping across the entire internet, so some sites specifically block traffic coming from them. This isn't something fixable by changing request headers or being a "nicer" bot — it's an IP-address-level block. The practical fix: when full-page scraping fails, fall back to summarizing the shorter RSS description instead of giving up on the article entirely. **Lesson**: some problems in distributed systems aren't bugs in your own code at all — they're the deliberate, reasonable defensive behavior of someone else's system, and the right response is a graceful fallback, not endless debugging of your own code looking for a mistake that isn't there.

### 8.8 Forgetting to pace out AI requests

The original Java backend explicitly waited 2 seconds between each AI API call specifically to avoid triggering Groq's rate limit too quickly. This detail didn't make it into the initial TypeScript rewrite. The bug wasn't caught by code review or type-checking — TypeScript happily confirms code is internally consistent, but it has no way of knowing an external service enforces a *timing* rule that the code doesn't respect. It was only caught by actually running the real pipeline against the live Groq API and watching, in real time via live server logs, exactly when and why it got cut off early. **Lesson**: some classes of bugs (timing, rate limits, external service behavior) are invisible to static analysis and type checking entirely — they only show up by actually running the system against the real, live external world and observing what happens, which is why testing against production-like conditions matters even when everything "looks correct" on paper.

### 8.9 A background task was silently getting killed, and throwing away completed work

A batch of articles kept staying "pending" run after run, even though the status page showed Groq still had plenty of quota left (hundreds of requests and thousands of tokens remaining) — which didn't add up. The first instinct was that this had to still be some Groq rate-limit edge case; it wasn't. Watching a real, manually-triggered run through `wrangler tail` (Cloudflare's live log-streaming command) showed exactly what was happening: the pipeline successfully summarized 6 out of 8 pending articles — each one logged as a success — and then this line appeared: `waitUntil() tasks did not complete within the allowed time after invocation end and have been cancelled`.

Here's the mechanism: when the manual "refresh" endpoint is called, the Worker immediately sends back an HTTP response ("refresh started") so the person calling it isn't left waiting, and keeps the actual pipeline running afterward via `ctx.waitUntil(...)` — a Cloudflare API specifically for "keep this work going a bit after the response is sent." But that extension has a limited time budget, and once it runs out, Cloudflare simply cancels whatever's still in progress — no error thrown to catch, no graceful shutdown, it just stops. The pipeline code only saved its results to storage once, at the very end of the entire run — so when it got cancelled partway through, none of that run's 6 successfully-summarized articles were ever written down anywhere. They were correctly summarized, that work genuinely happened and genuinely cost real Groq API quota, and then it was thrown away completely, as if it had never happened. The next run would find the exact same 8 (now sometimes fewer, sometimes the same) articles still pending, with no way to tell from the outside that real work was happening and just quietly evaporating.

The fix: save each article to storage *immediately* after it's processed, not batched up for one save at the end. Now if a run gets cancelled partway through, everything up to that point is already safely stored — worst case, only the one article that was mid-save at the exact moment of cancellation might need redoing, not the entire batch. Verified by deliberately re-running the same scenario and watching the pending count actually drop (8 → 3) instead of staying frozen.

**Lesson**: "the operation finished successfully" and "the result was saved" are two different claims, and code that only makes the second claim true at the very end of a long process is fragile — anything that can interrupt execution partway through (a crash, a timeout, a killed background task, a deployment happening mid-run) turns completed, valid work into work that never happened at all, from the system's point of view. Saving incrementally, as progress is actually made, is a broadly useful pattern for anything long-running and interruptible — not just this specific Cloudflare quirk. It's also a good example of why "the numbers on a dashboard don't add up" is worth actually investigating with real logs rather than guessing at an explanation that merely sounds plausible.

### 8.10 Filters that were supposed to work together were silently replacing each other

The user noticed something subtle just by using the site: the default "All" view had no scrollbar (not much content), but clicking the "Cricket" category filter suddenly showed enough content to scroll — an inconsistency with no obvious cause from the UI alone. The actual backend filtering code used a chain of `if / else if` checks: if a keyword search was active, use *only* that; otherwise if a source was picked, filter by *only* that; otherwise if a category was picked, filter by *only* that; otherwise fall back to filtering by date. This structure meant these filters were being treated as mutually exclusive alternatives rather than combinable constraints — picking a category silently discarded the date filter entirely (showing that category's articles across the *entire* multi-day retention window), while the plain "All" view (no category/source/keyword active) was the only case that ever got date-filtered at all. Two views that looked like they should behave consistently ("all articles" vs. "just the cricket ones") were actually operating under completely different rules, invisibly. This exact `if / else if` structure had been ported directly from the original Java backend's query logic, without anyone questioning whether the underlying behavior was actually sensible — it likely had the same inconsistency, just never surfaced or noticed there.

The fix: rewrite the filtering as a sequence of independent, optional conditions — if a keyword is given, apply it; if a source is given, apply it; if a category is given, apply it; if a date is given, apply it — each one narrowing down whatever the previous ones already narrowed down, rather than one replacing all the others. Combined with [Problem 7.7](#77-show-everything-cached-by-default-the-date-picker-is-opt-in-not-a-default-filter)'s change to stop defaulting to "today," this made every combination of filters behave predictably and consistently with each other.

**Lesson**: when several filters are meant to work *together* (narrowing a result set jointly), implementing them as a chain of `if / else if` — where only one branch ever runs — is an easy, easy-to-miss mistake, because each individual branch looks completely correct in isolation; the bug only shows up in how the branches interact (or fail to). It's also a good example of how copying working logic from one codebase into another can carry over a design flaw that nobody happened to notice in the original, simply because nobody had used it in a way that exposed it yet.

### 8.11 Disabling a source didn't fix the backlog, because the real bottleneck was somewhere else

BBC News's backlog had grown to roughly 60% pending — clearly the worst of the six sources — so the obvious-seeming fix was to disable it, freeing up Groq's rate-limit budget for everyone else. It was disabled via the new manual toggle, and it worked exactly as designed: BBC's own pending count froze in place. But a comparison taken about 5–6 hours later showed the *other* five sources had all gotten worse in the meantime, not better — the overall pending percentage across the whole site actually went up, from 38% to 43%.

The instinct "disabling the worst offender should free up quota for everyone else" turned out to rest on an assumption that wasn't true here: that sources were mainly competing *with each other* for a shared budget. Looking at the actual numbers told a different story — the last run had been rate-limited again, having cleared only 4 backlog articles while 15 new ones had arrived, and the Groq quota snapshot captured at the moment of that rate limit showed the *token* budget (not the request budget) sitting at its full limit, exhausted in essentially one call. Groq's free tier enforces a small **per-minute token budget**, easily used up by a single long article's summarization request — which meant almost every hourly run was going to get rate-limited after clearing only a handful of articles, regardless of which sources were competing for that budget. Disabling BBC changed *who* was competing for the scraps, not how many scraps there were.

The actual fix layered a second mechanism on top of the manual toggle rather than replacing it: an automatic per-source circuit breaker (see [Section 7.10](#710-a-per-source-circuit-breaker-not-just-a-manual-switch)) that stops a source from fetching new articles once its own backlog gets too deep, so no single source's inflow can keep outrunning the shared, genuinely-scarce processing budget — a problem a manual "pick a source to disable" lever can't solve on its own, because the ceiling is on total throughput, not on any one source's fair share of it.

**Lesson**: a plausible-sounding fix ("the worst offender is competing for the same resource, so remove it") is worth actually verifying against real before/after numbers rather than assuming it worked because it made intuitive sense — the actual constraint here (a small per-minute token ceiling) wasn't visible from the symptom alone (one source's backlog looking worse than the others), only from checking the underlying rate-limit data and comparing system-wide numbers over time, not just the one source that prompted the question.

### 8.12 A plausible-sounding Workers AI model ID turned out to be deprecated

Adding Cloudflare Workers AI as a summarization fallback (7.12) meant picking a specific model ID to call. The first choice, `@cf/meta/llama-3.1-8b-instruct` (no suffix), looked like a completely reasonable, standard model name — and every single call to it failed immediately with an error code, caught right away by watching live logs (`wrangler tail`) rather than waiting for a user report. It turned out that specific model had been deprecated as of a date shortly before this was written, in favor of a `-fast` variant of the same model. The fix was simply using the correct, current model ID — but the mistake itself is a useful data point: a model name can be syntactically valid, semantically plausible, and still refer to something that no longer exists or has been superseded, and neither TypeScript nor the code's own logic has any way to know that ahead of time.

**Lesson**: when integrating with an AI provider's model catalog, a model ID "looking right" isn't the same as it being current — checking the provider's own up-to-date model list or docs page before relying on a specific ID is worth the extra minute, especially for fast-moving catalogs like Workers AI's, and watching live logs immediately after a change is how this got caught in minutes rather than silently failing for a while.

### 8.13 A retired AI model silently froze the entire pipeline for two weeks

Around August 18, 2026, the site stopped getting any new articles. Nothing had been deployed; no code had changed in a month. The `/status` page looked completely healthy — it showed the pipeline running every hour, right on schedule.

The cause: **Groq retired the AI model this project had always used** (`llama-3.3-70b-versatile`). Groq had announced the retirement back in June; from mid-August, every request to that model came back as an HTTP 404 error ("not found"). That one dead model cascaded into a total outage through three compounding weaknesses:

1. **The retry logic treated "model doesn't exist" like a temporary glitch.** When a Groq call failed, the code retried it 3 times with growing pauses (5 seconds, then 10) before giving up — sensible for a brief network hiccup, useless for a model that is never coming back. Worse, only one *specific* kind of failure (a rate-limit response) told the pipeline "stop using Groq for the rest of this run and use the backup instead." A 404 wasn't that kind, so the pipeline kept trying Groq — and burning those 15-second retry cycles — for *every single article and every translation*, run after run.

2. **Those wasted retries used up a hidden per-run budget.** A Cloudflare Worker is allowed only a limited number of outbound requests per run — 50 on the free plan — shared across everything: AI calls *and* the RSS feed fetches. The translation-repair and cleanup steps ran first and made dozens of doomed Groq calls, exhausting the budget before the pipeline ever got to the step that fetches new articles. So every feed fetch failed with "too many requests," and zero new articles were found — every hour, for over two weeks.

3. **The health check only proved the run *ended*, not that it *did anything*.** The "last run" timestamp on the status page is written at the very end of a run. The run was reaching the end (having accomplished nothing), so the timestamp kept updating and everything looked fine. The failure was only visible by streaming the live logs (`wrangler tail`) and watching the `HTTP error: 404` messages pile up followed by "too many requests."

The fix had three parts: **(1)** point the config at Groq's recommended replacement model (`openai/gpt-oss-120b`); **(2)** treat *any* "your request was wrong" response from Groq (a bad API key, a missing model — the whole 4xx family, except rate-limits) as final, not worth retrying, and have it immediately switch the run over to the Cloudflare backup — the same way a rate-limit already did; and **(3)** reorder the pipeline so fetching new articles happens *first*, before any AI work, so this class of failure can never again starve the one step that can't be caught up later (see [Section 7.16](#716-fetch-the-feeds-before-any-ai-work-so-a-broken-ai-provider-cant-starve-the-whole-pipeline)).

**Lessons** (several, and most of them are echoes of earlier problems in this very document):
- **"The call came back" and "the call did what I asked" are different claims** — a 404 response *is* a response; code that only distinguishes "responded" from "threw an exception" will loop forever on a permanent, well-formed failure. (Same shape as [8.9](#89-a-background-task-was-silently-getting-killed-and-throwing-away-completed-work) and [7.14](#714-detecting-a-translation-that-silently-didnt-happen).)
- **Retry only what retrying can fix.** "Wait and try again" is right for a timeout or a 5xx server error; it's actively harmful for a 4xx, which means *the request itself* is wrong and will be wrong every time.
- **A dependency you don't control will be discontinued on someone else's schedule.** Third-party model catalogs churn (this is the *second* model-retirement in this project — see [8.12](#812-a-plausible-sounding-workers-ai-model-id-turned-out-to-be-deprecated)); the resilient design isn't "pick a model that won't be retired," it's "fail over cleanly to a backup when one is."
- **A health signal that can't tell "working" from "running but doing nothing" is worse than no signal** — it actively delays discovery. A useful check would assert *"the last run fetched or summarized at least something"*, not merely *"a run finished."*

### 8.14 The same story showed up twice because one source changed its own URL between runs

The user noticed duplicate articles in the list — the same headline appearing twice. All the duplicates were from one source, Dainik Bhaskar. Comparing the two copies of each pair showed they were genuinely the same story: identical headline, identical publish time, identical trailing ID number in the link. The only difference was the link itself — one copy's URL had an extra `/g/` segment near the start (`bhaskar.com/g/national/news/…`) and the other didn't (`bhaskar.com/national/news/…`).

The pipeline avoids re-adding an article it already has by checking whether the article's URL is already in storage — an exact, character-for-character string match. That works as long as a given story always has exactly one URL. But Bhaskar's RSS feed serves the *same* story under both URL forms and flips between them from one hourly run to the next: one run's feed lists the story with `/g/`, the next run's lists it without. To the exact-match check, the second form is a URL it has never seen, so the story gets treated as brand new — fetched, scraped, and summarized a second time (a wasted AI call), and both copies end up on the site. The giveaway was in the timestamps: the two copies of each pair were created exactly one hour apart, i.e. on consecutive runs.

The fix has two halves, both deliberately scoped to Bhaskar alone (every other source has stable, single-form URLs and is left completely untouched): **(1)** before comparing or storing a Bhaskar URL, strip the optional `/g/` segment so both forms collapse to one canonical spelling — now the second form matches the first and the duplicate is never created; **(2)** a one-time cleanup pass, which also runs on every future pipeline run as a safety net, that scans the existing stored articles, finds any Bhaskar entries that are the same story under the two URL forms, and keeps just one of each (preferring the copy that already has a finished AI summary). Shipped September 4, 2026; the next hourly run collapsed the six existing duplicate pairs and rewrote the affected URLs to the canonical form.

**Lesson**: "the URL is the unique ID for a thing" is an assumption worth being suspicious of when the URL comes from someone else's system — a site can and will serve the same content at more than one address, and change which one it advertises without notice. Deduplicating on a *normalized* form of the identifier (or on a more stable field, like the numeric story ID embedded in Bhaskar's links) is more robust than trusting the raw string. The fix was kept as narrow as possible — one source, one known URL quirk — rather than normalizing every source's URLs and risking a new problem somewhere that was working fine.

---

## 9. Glossary — Terms Explained Simply

- **API (Application Programming Interface)**: A defined way for one piece of software to ask another piece of software to do something or hand back data — e.g., "give me the current weather" — usually over the internet using HTTP.
- **API key**: A secret password-like string that identifies who's making a request to an API, so the provider knows who to bill or restrict.
- **Background task (`waitUntil`)**: Work a serverless function keeps doing *after* it has already sent back its response, instead of making whoever's waiting sit through the whole thing. Cloudflare Workers offer this via `ctx.waitUntil(...)`, but it comes with a limited extra time budget — if the background work doesn't finish before that runs out, the platform cancels it outright, with no error to catch. See [Problem 8.9](#89-a-background-task-was-silently-getting-killed-and-throwing-away-completed-work).
- **Circuit breaker**: A pattern where a system automatically stops doing something once a condition gets bad enough (here: a source stops fetching new articles once its own backlog gets too deep), and automatically resumes once that condition improves — without a person needing to notice and flip a switch. See [Section 7.10](#710-a-per-source-circuit-breaker-not-just-a-manual-switch).
- **CORS (Cross-Origin Resource Sharing)**: A browser security rule blocking a webpage from freely making requests to a different website's server unless that server explicitly allows it. See [Section 3.1](#31-cors-blocks-a-browser-from-fetching-most-other-websites-data).
- **Cron job / Cron trigger**: A way of scheduling code to run automatically at specific times or intervals, without a person manually starting it.
- **CSS selector**: A pattern used to identify specific elements on a webpage (e.g., "the `<div>` with class `article-body`"), used both for styling and, here, for extracting specific content while scraping.
- **Environment variable**: A named piece of configuration data (like a URL or a secret key) kept separate from the actual code, so the same code can behave differently depending on where it's running (e.g., local testing vs. the live website) without editing the code itself.
- **HTTP / HTTP request**: The standard protocol (set of rules) computers use to talk to each other over the web — every webpage load, API call, and file download is an HTTP request/response underneath.
- **JSON**: A simple, widely-used text format for representing structured data (objects, lists, text, numbers) that's easy for both humans to read and computers to parse — used constantly for API responses.
- **KV store (key-value store)**: A very simple form of data storage — just labeled slots holding data — without the complex querying capabilities of a full database. See [Section 5.2](#52-cloudflare-workers-kv).
- **Rate limit**: A cap an API provider enforces on how many requests you can make in a given time window, to prevent overload/abuse — going over it gets your request rejected until the window resets.
- **RSS feed**: A standardized, machine-readable format websites publish listing their latest content. See [Section 5.14](#514-rss--atom-feeds).
- **Scraping**: Automatically extracting information from a webpage's HTML, as opposed to reading it via an official API.
- **Serverless**: A way of running code where you don't manage an actual server that's always on — code runs on-demand, in response to specific triggers, and you're generally only charged for the time it's actually executing. See [Section 4.1](#41-why-serverless-solves-this-without-breaking-the-free-and-easy-goal).
- **SPA (Single-Page Application)**: A website that loads one HTML page and then uses JavaScript to change what's displayed as the user navigates, rather than requesting a whole new page from the server every time.
- **Static site**: A website made of plain, pre-built files (HTML/CSS/JS) with no server-side code running — extremely cheap and simple to host, but can't do anything requiring secret credentials or scheduled background work on its own.
- **Subrequest**: Any outbound network request a serverless function makes while handling one invocation (an API call, fetching a webpage, etc.). Platforms cap how many are allowed per invocation — Cloudflare Workers' free plan allows 50, the paid plan 1000 — and this cap is shared across *every* outbound call the run makes. Exhausting it makes all further requests in that run fail. See [Section 8.13](#813-a-retired-ai-model-silently-froze-the-entire-pipeline-for-two-weeks).
- **TypeScript type-checking**: The process of verifying, before code ever runs, that the *shapes* of data being passed around match what each piece of code expects.
- **Version control (Git)**: A system for tracking every change made to a project's code over time. See [Section 5.17](#517-git-and-github).

---

## 10. What a Beginner Can Learn From This Project

- **"Can I build X in just React?" is usually really asking "does X need a secret, need to talk to other websites, or need to run on a schedule?"** — if yes to any of those, some form of server-side code is unavoidable, but that doesn't mean you need a traditional expensive always-on server; serverless functions exist specifically for this middle ground.
- **CORS, API key security, and background scheduling are three of the most common reasons a "simple frontend-only" idea turns out to need a backend.** Recognizing these three patterns early saves a lot of wasted effort trying to force a purely client-side solution to work.
- **"Free tier" varies enormously between providers for the exact feature you need** — always check the specific limitation (like Vercel's once-daily cron cap) rather than assuming all free tiers are roughly equivalent.
- **Environment variables aren't one uniform thing** — build-time vs. runtime, and browser vs. server, are different contexts that read configuration differently, and mixing them up is an extremely common real-world bug (see [Problem 8.5](#85-environment-variables-set-in-the-dashboard-didnt-affect-the-build)).
- **Not everything that goes wrong is your bug** — sometimes it's another system's deliberate, reasonable behavior (like a site blocking a known scraping IP range), and the right engineering response is a graceful fallback, not more debugging of code that was never broken.
- **Type-checking and code review can't catch everything** — timing-sensitive behavior and how external services actually behave under load can only be discovered by really running the system and watching it happen, which is why testing against real conditions (even manually, even once) matters.
- **Secrets (API keys, tokens, passwords) should never be pasted into a chat log, committed to a repository, or embedded in frontend code** — they should be entered directly into the tool that needs them (a terminal prompt, a platform's dedicated "secrets" UI), kept out of any place that might be logged, screenshotted, or shared.
- **Automating deployment (so pushing code automatically makes it live) removes an entire category of "I forgot to redeploy" mistakes** — investing a small amount of time in CI/CD (Continuous Integration/Continuous Deployment, i.e. automated build-and-deploy pipelines) pays off very quickly even on a small personal project.
- **"It ran successfully" and "the result was saved" are not the same claim** — any code that does a batch of work and only persists the results at the very end is one crash, timeout, or cancellation away from throwing all of it away, even work that completed correctly. Saving progress incrementally, as it actually happens, is a cheap and broadly useful habit for anything long-running (see [Problem 8.9](#89-a-background-task-was-silently-getting-killed-and-throwing-away-completed-work)).
- **When numbers on a dashboard don't logically add up, that's worth actually investigating with real logs, not explaining away with the first plausible-sounding guess** — the instinct here was "must still be the Groq rate limit," and the real cause turned out to be something else entirely that only became obvious by watching live execution logs.
- **Small, easy-to-dismiss UI observations (like "this page doesn't scroll but that one does") are often the first visible symptom of a real underlying bug** — the person actually using the product day to day will often notice these inconsistencies before anyone reviewing the code would, simply because they're the one clicking through every combination of filters/states in the course of normal use.
- **A chain of `if / else if` conditions means "pick exactly one," which is the wrong shape whenever the real intent is "apply whichever of these are active, together"** — each individual condition can look perfectly correct on its own while the overall behavior is still wrong, because the bug lives in how the branches exclude each other, not in any single branch.
- **Defaults matter as much as the features themselves** — a feature (a date filter) can be implemented perfectly and still make the product feel worse if the *default* state it starts in doesn't match what most users actually want to see first.
- **"Process things fairly" and "process things in the order they arrived" are not the same goal, and a fixed processing order quietly picks the second one even when you meant the first** — a strict source-by-source order looks perfectly reasonable until whichever source sits last in that order starts starving, and the fix (round-robin interleaving) only becomes obvious once you're looking for "is every group getting an early turn," not just "is the code doing what it says."
- **A fix that makes intuitive sense is still worth checking against real before/after numbers** — disabling the single worst-looking source felt like the obvious lever to pull, and it worked exactly as designed for that one source, while the system-wide number it was supposed to improve got worse anyway, because the actual constraint (Groq's per-minute token budget) wasn't about which sources competed for it at all (see [Problem 8.11](#811-disabling-a-source-didnt-fix-the-backlog-because-the-real-bottleneck-was-somewhere-else)).
- **An automatic circuit breaker beats a manual switch for a problem that recurs on its own** — a manual per-source toggle is useful for "I've decided this should stop," but a condition that can quietly recur on any source, at any time, without anyone watching (a backlog creeping past a healthy size) is better served by a mechanism that both engages *and disengages* itself, so fixing it doesn't depend on someone noticing and remembering to flip it back.
- **A model built specifically for a narrow task isn't automatically better at it than a larger, general-purpose one** — a dedicated translation model with no world knowledge produced worse real-world results than a general LLM, because the task quietly depended on recognizing proper nouns, not just grammar (see [Section 7.13](#713-translation-accuracy-needed-a-model-with-real-world-knowledge-not-just-a-language-model)).
- **A "successful-looking" result and a "correct" result are different claims, and code that only checks the first one can create bugs that are invisible to its own retry logic** — a translation that silently failed but still returned a well-formed string looked identical to a real success, which meant the exact mechanism built to catch failures couldn't see this particular kind of failure at all (see [Section 7.14](#714-detecting-a-translation-that-silently-didnt-happen)).
- **When matching an existing visual reference, read its actual computed CSS instead of eyeballing a screenshot** — this turns "make it look more like X" into a short list of concrete, verifiable numbers (font sizes, colors, padding) instead of a round of guesswork (see [Section 7.15](#715-matching-a-reference-design-by-comparing-actual-computed-styles-not-eyeballing-a-screenshot)).
- **Only retry what retrying can fix** — a timeout or a 5xx server error deserves a retry; a 4xx (bad request, missing model, dead key) means the request itself is wrong and will be wrong every time, so retrying it just wastes time and budget while hiding the real problem (see [Section 8.13](#813-a-retired-ai-model-silently-froze-the-entire-pipeline-for-two-weeks)).
- **A monitoring signal that can't distinguish "working" from "running but doing nothing" is worse than nothing** — it delays discovery of an outage instead of surfacing it. "A run finished" is a weak check; "the last run actually fetched or produced something" is a useful one.
- **A third-party dependency will be discontinued on its owner's schedule, not yours** — external model catalogs, APIs, and services get retired regularly; resilience comes from failing over cleanly to a fallback, not from betting on a particular one sticking around.
- **When work items share one exhaustible budget and might not all finish, do the irreplaceable ones first** — new articles from an RSS feed can't be fetched later (the feed moves on); a summary can always be generated on the next run. Order by "what's unrecoverable if skipped," not by "what came first in the code" (see [Section 7.16](#716-fetch-the-feeds-before-any-ai-work-so-a-broken-ai-provider-cant-starve-the-whole-pipeline)).
- **An identifier that comes from someone else's system isn't guaranteed to be stable or unique** — one source served the same story at two different URLs and alternated between them run to run, so deduplicating on the exact URL string silently created duplicates. Match on a normalized form of the identifier (or a more stable field) when the raw value isn't under your control (see [Section 8.14](#814-the-same-story-showed-up-twice-because-one-source-changed-its-own-url-between-runs)).

---

## 11. Quick Reference

- **Live site**: https://nexbrief-v2.ameettechademy.workers.dev
- **Status/health page**: https://nexbrief-v2.ameettechademy.workers.dev/status
- **Backend API**: https://nexbrief-worker.ameettechademy.workers.dev
- **Source code**: https://github.com/yaksha-ameet-khemani/nexbrief-v2
- **Current live status / operational details**: see `STATUS.md` in this same folder — that file is the "what's true right now" document; this file is the "why does it work this way" document.
- **Original plan document (pre-build)**: see `PLAN.md` in this same folder.
