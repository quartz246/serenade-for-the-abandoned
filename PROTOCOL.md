# DAEMON wire protocol (browser <-> game server)

One WebSocket at `ws://<host>:8787/ws`. JSON messages, one object per frame.
The server also serves the static web UI from `web/` at `http://<host>:8787/`.

## The world
- 7 boards, ids 1..7, names "G1".."G7". One board is the HOST (default 1).
- Each board has a camera. **Camera on board i sees boards i+1 and i+2** (mod 7, ids wrap 7 -> 1).
- Each player holds ONE seat = ONE camera. A player only ever receives light from the 2 boards their camera sees.
- The ghost writes a spell on the board it is on. Every token it writes = one flicker of that board's LEDs + one audible tick for everyone.
  - A token that is a board name ("G1".."G7") flashes in THAT board's colour. Other tokens flash white-ish.
- The crowd shares ONE gun. Firing it reboots a board (real reboot, ~66 s measured). If the ghost is there, it dies. If not, that board and its camera are dark until it comes back, and the gun needs 60 s to recharge.

## Server -> client

```js
{type:"hello", seat:3, token:"uuid", sees:[4,5], host:1, level:1, minSpell:20,
 boards:[{id:1,name:"G1",color:"#ff3b3b"}, ...7]}

{type:"state",
 phase:"lobby"|"night"|"meeting"|"won"|"lost",
 now: 1733000000000,            // server ms clock
 level: 1, host: 1, nightStartedAt: ms|null,
 gun: {charge: 0.0..1.0, ready: true|false},
 dark: [boardId, ...],          // boards currently rebooting (their camera is dark too)
 seats: [{seat:1, kind:"human"|"agent"|"empty", name:"..."}, ...7],
 votes: {"4": 2, "6": 1},       // live votes per board
 quorum: 3,                     // votes needed on one board to fire
 meeting: null | {endsAt: ms, notes: [{seat, name, text, at}]}  // notes only filled when revealed
}

{type:"flicker", board:4, color:"#ffffff", level:0.0..1.0, at: ms}
   // ONLY sent for boards your camera sees, and only while your own camera is not dark.

{type:"tick", at: ms}            // every token, sent to everyone (the sound of the ghost writing)

{type:"event", kind:"shot"|"hit"|"miss"|"drag"|"blocked"|"recharged"|"boot"|"meeting"|"info",
 board: 4|null, text:"human readable line"}

{type:"end", result:"won"|"lost",
 path:[2,3,4], spells:[{board:2, text:"..."}, ...]}   // full reveal after the game
```

## Client -> server

```js
{type:"join", name:"abe", token?:"uuid"}  // token from a previous hello reclaims your camera within 30 s of a drop
{type:"start", level:1}          // lobby only: begin the night
{type:"note", text:"G4 flickered red twice at 0:41"}   // private until a meeting reveals all notes at once
{type:"meeting"}                 // call a meeting: game freezes, notes revealed together, vote
{type:"vote", board:4}           // vote where to shoot; 0 = withdraw vote
```

## Rendering contract (web)
- Your camera view shows the 2 boards you see, each a strip of 21 LEDs, in a dark room.
- On `flicker` light that board's strip in `color` at `level`, decaying over ~250 ms.
- On `tick` play a short dry click (Web Audio, no files).
- A board in `state.dark` renders as dead/black. If YOUR seat's board is dark, your whole feed is static/no signal.
- If the host is one of the boards you see, its strip also shows the gun charge as a bar (`state.gun.charge`).
