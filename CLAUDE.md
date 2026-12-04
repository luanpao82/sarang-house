# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

Sarang House — bilingual (EN/KR) Next.js community website for a Korean American organization in Florida. Auto-deploys on Vercel via push to main. Includes a daily news pipeline that scrapes, translates, emails, and publishes immigration/Florida news.

## Commands

```bash
npm run dev        # local dev server (http://localhost:3000)
npm run build      # production build
npm run lint       # eslint

# Daily news pipeline (normally runs via launchd, not manually)
node scripts/fetch-news.js         # scrape Google News → public/news.json
node scripts/send-news-email.js    # generate newsletters + send email
bash scripts/daily-news-update.sh  # full pipeline: fetch → email → git push
```

## Important: Next.js 16.2.0

This project uses Next.js 16.2.0 with React 19. APIs and conventions may differ from older versions in training data. Read `node_modules/next/dist/docs/` before writing code. Heed deprecation notices.

## Architecture

**Frontend**: Single-page app with App Router (`src/app/`). Home page composes 8 section components. One additional route: `/news-archive`.

**Bilingual system**: All components use `useLang()` hook from `src/hooks/useLang.ts`. Navigation toggle saves preference to localStorage and dispatches `CustomEvent("langchange")` — all components listen and re-render. All components are `"use client"`.

**Styling**: Tailwind CSS v4 with inline `@theme` in `globals.css` (no separate tailwind.config). Custom palette: cream, terracotta, green, warm-gray. Fonts: Inter (Latin) + Noto Sans KR (Korean) via `next/font/google`.

**No API routes** — data is static JSON in `public/` (news.json, news-archive.json), rebuilt daily.

## Daily News Pipeline

Runs Mon–Sat at 9AM via macOS launchd (`com.saranghouse.daily-news`). Skips Sundays.

```
fetch-news.js → translate via claude CLI (haiku) → news.json + news-archive.json
    ↓ (if changed)
send-news-email.js → HTML newsletters (EN/KR) in public/newsletter/ → email via Gmail
    ↓
git commit + push → Vercel auto-rebuild
```

**fetch-news.js rules**:
- 2 immigration + 3 Florida articles per day (5 total)
- Google News RSS with `when:1d` filter — only today's articles selected
- Dedup: exact title match + semantic keyword overlap (≥50%)
- Translation: shells out to `~/.local/bin/claude -p [prompt] --model haiku`

**send-news-email.js**:
- Reads subscriber list from `scripts/subscribers.xlsx`
- Generates bilingual newsletters with language switch links
- Sends via Nodemailer (Gmail app password)
- Secrets live in the git-ignored `.env` at the repo root: `GMAIL_APP_PASSWORD`, and `NEWS_TEST_RECIPIENT` for `--test` (sends to that one address only). Never hardcode them.

## Path Alias

`@/*` maps to `./src/*` (tsconfig paths).

## Deployment

Vercel auto-deploys on push to `main`. Newsletter HTML files are committed to `public/newsletter/` so language switch links work as static files on the deployed site.
