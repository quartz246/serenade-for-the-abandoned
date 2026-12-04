# Galileo organs — requirements

Each resurrected Galileo is an agent (agentd, a mini-swe loop on the board's own chip, thinking through Kiro CLI).
Today its only tool is "run one shell command". This feature gives every board **its own organs as tools**:
the heart can feel the key turning, the light can see the flame, the ears can listen, the voice can sing,
and every board can change its own lamp, speak, and write a note to another board.

## R1 — one organ per board, from the steering file
- The organ of each board comes from the JSON block in `.kiro/steering/serenade.md` (board → organ). Never hard-code it twice.
- WHEN a board asks "who am I" THEN it gets its board number, organ, color, whether it is awake, and the spring level.

## R2 — tools every board has
- `lamp <mood> [seconds]` — shade its own lamp on board 1's strip with one of the moods in `server/moods.js` (MOOD_WORDS). Any other word is refused with the list.
- `say "<text>"` — speak one line in its own voice (the hub's voice: journal, page, phone speaker). At most 200 characters.
- `note <organ> "<text>"` — write a note to another board, by organ name. The note shows in the chain on the control room.
- `hum [hum|ah] [seconds]` — join the boards' choir: this board sings its own chord tone of the waltz (as in video 3's "boards hum together") on the phone's Bluetooth speaker and the control room, for up to 60 s. Every board can hum; when several hum at once they sing together.

## R3 — tools only the organ's own board has
| board | organ | tool | what it returns |
|---|---|---|---|
| 1 | lights | `lamps` | every lamp's current color/level/pattern on the strip |
| 2 | heart | `feel` | is the key being wound: winding, score, threshold, distance mm |
| 3 | light | `see` | light level, base, ratio, flicker, candle yes/no/unknown |
| 4 | voice | `sing "<text>"` | speaks the line out of board 4's own serial jack (1-bit audio), returns seconds played |
| 5 | eyes | `look` | `saw` (scene.look.text) and `ageS` (seconds since scene.look.at); "not available" when there is no look (never invented) |
| 6 | ears | `listen` | `loudness`, `ageS` (senses.ears, null when the phone is not listening), `heard` (scene.heard: at, rms, notes, tonal, words), `tune` ({key: keyName + ' ' + mode, bpm}), `talk` (last 3 of scene.talk: who, text); "not available" when missing |
| 7 | memory | `recall` | tunes heard before, last plays |
- WHEN a board calls another organ's tool THEN it is refused (403) with "that is <organ>'s organ, ask it with note".

## R4 — safety
- The organ service answers only the board IPs in `boards/boards.json` plus this computer. Everything else: 403.
- It never runs a command a board typed. Every action is a fixed, checked handler.
- Writes go through the hub's local API (`/heart/api/*` on 127.0.0.1:8190); the strip is never driven directly (the hub owns the lamps).
- Missing sense data is reported as "not available", never guessed.

## R5 — the same organs for Kiro
- An MCP server exposes the same tools to Kiro. With `BOARD=n` it exposes only that board's tools (R2 + its own R3 tool).
- `.kiro/agents/g1.json` … `g7.json`: one Kiro custom agent per board, its prompt in the board's voice (serenade.md), its tools only its organs.

## R6 — proof
- Property test: for any board 1..7 and any tool, allowed ⇔ tool ∈ common ∪ {own tool}. For any IP not in boards.json (and not local): always 403.
- Unit test: unknown mood refused; text over 200 chars cut; missing senses → "not available".
- On real hardware: board 2's agent, given "is anyone winding you?", calls `organ feel` and answers from its output.
