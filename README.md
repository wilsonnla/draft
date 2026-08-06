# Draft War Room

A live big-screen companion board for an ESPN fantasy football draft.

You still draft in the ESPN app — this doesn't replace it and never makes a
pick for you. It watches the draft and turns it into something the room can
look at: who's on the clock, every roster filling in, and picks landing in real
time. Because it's a URL rather than an app on the host's laptop, whoever isn't
in the room sees exactly the same board at the same moment.

![The board](docs/board.png)

## What's here

| Route | For | Shows |
|---|---|---|
| `/board` | the TV | On the clock, pick feed with reach/steal calls, full roster grid, position ticker with run alerts |
| `/phone` | everyone's phone | Your roster, how many picks until you're up, recent picks |
| `/admin` | the commissioner | Feed health, manual pick entry, undo |

All views share one live WebSocket feed, so they're always in sync.

## Setup

### 1. Install

```bash
npm install
cp .env.example .env
```

### 2. Fill in `.env`

**`LEAGUE_ID`** — from your league URL:
`fantasy.espn.com/football/league?leagueId=XXXXXXX`

**`ESPN_SWID` and `ESPN_S2`** — only needed for a private league. To check
whether yours is private, open your league URL in a private/incognito window:
if it asks you to log in, it's private.

To get them: log into ESPN in a browser → DevTools → Application → Cookies →
`https://fantasy.espn.com`. Copy `SWID` (keep the curly braces) and `espn_s2`
(a long string). These are session credentials — they go in `.env`, which is
gitignored, and never into the repo.

**`PARTY_PASSCODE`** — anything. The deployed site is public, so this keeps
strangers out. Share it in the group chat.

### 3. Verify ESPN access before anything else

```bash
npm run verify:espn
```

This is the gate. If it prints your real team names and manager names,
everything else is plumbing. If it fails, the error says which knob to turn —
expired cookies and a wrong season are the two common ones.

Then cache player metadata (picks come back from ESPN as bare numeric ids):

```bash
npm run cache:players
```

Re-run this the morning of the draft to pick up rookies and late roster moves.

### 4. Run it

```bash
npm run dev          # http://localhost:5173
```

Or production-style:

```bash
npm run build && npm start   # http://localhost:3000
```

## Rehearsing without a draft

The riskiest unknown in this whole thing is whether ESPN's undocumented draft
endpoint updates promptly during a live draft. You can exercise everything
except that with the built-in mock:

```bash
# terminal 1 — a fake ESPN shaped like our league, that drips out picks
npx tsx scripts/mock-espn.ts --teams 6 --rounds 21 --speed 6

# terminal 2 — a throwaway player cache matching the mock's synthetic ids
ESPN_BASE_URL=http://localhost:3100/apis/v3/games/ffl/seasons \
  LEAGUE_ID=1234567 PLAYER_CACHE_PATH=data/players.mock.json npm run cache:players

# terminal 2 — point the real app at it
ESPN_BASE_URL=http://localhost:3100/apis/v3/games/ffl/seasons \
  LEAGUE_ID=1234567 PLAYER_CACHE_PATH=data/players.mock.json npm run dev
```

`PLAYER_CACHE_PATH` matters: the mock hands out its own player ids, so caching
them at the default path would overwrite the real cache with fake players — and
you would not notice until draft night, when every pick renders as a bare id.

This runs the real poll loop, real diffing, real WebSocket fanout and the real
board — only the upstream data is synthetic. Use it to practise the manual-mode
switch and to see how the board looks on your actual TV.

It can also break on purpose, which is the part worth rehearsing:

```bash
npx tsx scripts/mock-espn.ts --fail-after 20    # ESPN starts returning 500s
npx tsx scripts/mock-espn.ts --stall-after 15   # picks stop arriving
npx tsx scripts/mock-espn.ts --stall-after 0    # the board as the party starts
npx tsx scripts/mock-espn.ts --no-pick-order    # ESPN hides the draft order
```

The mock deliberately mirrors two things real ESPN does that are easy to get
wrong: it pre-creates an empty slot for every pick in the draft (126 of them,
with `playerId: -1`) before anyone has drafted, and it drafts in an order that
is *not* team-id order.

## The one thing still untested

Whether ESPN's draft endpoint updates *during* a live draft. Auto-follow rests
entirely on it, and it cannot be rehearsed against the mock — it needs a real
draft. Do this once before Saturday:

1. In ESPN, join a mock draft (Fantasy Football → Mock Draft Lobby).
2. Run the watcher against it, then draft:

```bash
LEAGUE_ID=<the mock league id> npm run watch:espn
```

It prints each pick as it appears, with the gap since the last one, and a
verdict when you stop it with Ctrl-C. Picks that were already on the board when
you started are excluded from the verdict — otherwise a finished draft would
report "yes, it works" without proving anything.

If picks show up within a few seconds of you making them, auto-follow works. If
they never show up, `/admin` manual mode produces an identical board — practise
it once, and you will not be learning it in front of everyone on Saturday.

## When ESPN misbehaves

The board doesn't depend on ESPN working. `/admin` has manual pick entry, and
manual picks flow through the identical state path — the board can't tell the
difference.

If the feed stalls mid-draft:

1. Open `/admin`, hit **Switch to manual** (this stops polling, so ESPN can't
   fight the person typing).
2. Type picks as they're called. Team auto-advances to whoever's next, so it's
   type-name-Enter, type-name-Enter.
3. A player not in the cache? Type the name anyway — free text is accepted.
4. Typo? **Undo last pick**.

The board shows a banner whenever it isn't confident it's current, so nobody in
the room mistakes a frozen screen for a live one.

## Running it for the party

Needs a persistent process — the poller runs continuously and WebSockets need a
long-lived connection, so serverless won't work.

### Off the host laptop, on the house wifi (what we're doing)

Everyone is in one room, so the simplest thing that works is the laptop driving
the TV. No hosting account, nothing to pay for, and the ESPN cookies never
leave the machine.

```bash
npm run build     # once — `npm run dev` will NOT work for guests
npm start
```

Boot prints the wifi address to share, e.g.:

```
[boot] Board:  http://10.0.0.47:3000/board?key=goraiders
[boot] Phone:  http://10.0.0.47:3000/phone?key=goraiders
```

Board link goes on the TV, phone link goes in the group chat.

Use `npm start`, not `npm run dev`: the dev server binds to localhost only, so
phones cannot reach it. `npm start` serves the built site and the socket on one
port, bound to every interface.

Two things that will bite otherwise:

- **Stop the laptop sleeping.** A suspended machine stops polling and drops
  every socket. On macOS: `caffeinate -i npm start`, or set Energy Saver to
  never sleep while plugged in. Closing the lid also suspends it.
- **Let it through the firewall.** macOS prompts on first run to allow incoming
  connections — say yes. If nobody sees the prompt, System Settings → Network →
  Firewall → Options, and allow `node`.

Worth a five-minute dry run on the actual party wifi before Saturday: build,
start, and load the phone link on your own phone.

### Fly.io, if you'd rather it be reachable from anywhere

```bash
fly launch --no-deploy
fly secrets set LEAGUE_ID=... ESPN_SWID='{...}' ESPN_S2=... PARTY_PASSCODE=...
fly deploy
```

`fly.toml` sets `auto_stop_machines = false`, which matters: a suspended
machine stops polling and drops every socket.

Any Docker host works too — the `Dockerfile` is a standard two-stage build.

Deploy a few days early, not on draft day. Then share one link:

```
https://your-app.fly.dev/board?key=YOUR_PASSCODE
```

The `?key=` means nobody has to type a passcode. Same link works for the TV,
phones, and whoever's watching from another timezone.

## Draft-night runbook

**Day before**
- [ ] `npm run cache:players`
- [ ] `npm run verify:espn` — confirm it still authenticates (cookies expire)
- [ ] `npm run watch:espn` against an ESPN mock draft — the one untested thing
- [ ] `npm run build && npm start` on the party wifi, then load the phone link
      on your actual phone. Get the firewall prompt out of the way now.
- [ ] Open `/board` on the actual TV and stand where people will sit. If you
      can't read it, the TV is further away than your laptop was.
- [ ] Check the TV browser doesn't sleep after an hour

**Draft day**
- [ ] `npm run cache:players` again
- [ ] `npm run build && npm start` (or `caffeinate -i npm start` so the laptop
      stays awake) — note the wifi URL it prints
- [ ] `/board` on the TV, fullscreen (F11)
- [ ] Share the `/phone?key=...` link in the group chat
- [ ] Have `/admin` open on a laptop or phone — that's your escape hatch
- [ ] Remote friend: same board link, plus FaceTime/Zoom on a tablet next to
      the TV so they're in the room rather than watching it

**If something goes wrong**
- Board frozen but banner says Live → refresh the TV browser
- Banner says feed is stale or ESPN is down → `/admin` → Switch to manual
- Board totally blank → check `/api/health`; if that's fine it's the browser,
  if it's not, restart the server (picks aren't lost — they rebuild from ESPN)

## Notes

- **The pick countdown is an estimate.** ESPN doesn't publish the live deadline
  for the current pick, so the board counts down from the league's pick timer
  starting when the last pick landed. Good enough to build tension; not
  something to argue over. ESPN's own clock is authoritative.
- **Reach/steal verdicts** compare the pick to ESPN's preseason draft rank, and
  only fire on genuine outliers (12+ slots) so the board doesn't become noise.
- **Restarting the server mid-draft loses nothing.** State is keyed by overall
  pick number and rebuilt from ESPN on the next poll.

## Development

```bash
npm test          # 75 tests: pick-order math, dedup, run alerts, ESPN parsing
npm run typecheck # both the server and web tsconfigs
npm run build
```

Layout:

```
src/shared/     types + pick-order math used by both sides
src/server/     espn/ (client, defensive parsing) · draft/ (state, poller) · ws/
src/web/        views/ (board, phone, admin) · components/ · lib/
scripts/        verify-espn · cache-players · mock-espn
```

The ESPN API is undocumented and changes without notice, so `src/server/espn/`
treats every field as optional and degrades rather than throwing. An unknown
player shows a placeholder name; it never takes the board down mid-draft.
