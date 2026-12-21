# Shark Club – Poker Simulator

Free-play poker club for friends and family, phone first (held upright). Play
chips only: they can't be bought or cashed out, and nothing of value can be won.

Live at https://sharkclub.uk (also https://shark-club-eight.vercel.app).

## What's in it

- **Lobby**: join with the club invite code, Bad Beat Jackpot board, open tables, tournaments
- **Tables**: Hold'em, PLO / PLO5 / PLO6, PLO Hi-Lo, Open Face and more; when a table is opened, the admin chooses whether bots fill empty seats
- **Tournaments**: Sit & Go, Spin & Gold and multi-table (up to 200 players); when a tournament is created, the admin chooses whether bots fill empty seats at the start
- **Admin** (PIN): players and chips, tables, rake, jackpot ladder, tournaments, emergency tools, reset club

## Run it locally

```bash
npm install
export ADMIN_PIN='your-admin-pin'
export SESSION_SECRET='long-random-string'
export CLUB_INVITE='your-invite'
env -u DATABASE_URL npm run dev
```

Open http://localhost:3000 (lobby `/lobby`, admin `/admin`). Without
`DATABASE_URL` a local in-memory database (PGlite) is used.

Environment variables:

- `ADMIN_PIN`: club admin login
- `SESSION_SECRET`: signs session cookies (set this in production)
- `CLUB_INVITE`: club invite code
- `DATABASE_URL`: Postgres (Neon) when published

## Build

`npm run build` runs the tests, then `next build`, then the database
migrations in `migrations/`. A change that breaks a test never goes live.

## Stack

Next.js + TypeScript on Vercel, Neon Postgres.
