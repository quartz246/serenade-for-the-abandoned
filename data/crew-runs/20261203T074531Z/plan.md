# Crew run: wake the boards, pass the notes, hum together

Conductor: `crew-conductor` (.kiro/agents/crew-conductor.json).
Members: the board agents `g1`..`g7` (.kiro/agents/gN.json). Each member runs the
organs MCP server (kit/host/organs-mcp.cjs) with BOARD=N, so it can reach only its
own organs: me, lamp, say, note, hum and its own sense.

Online boards today: G1 lights, G2 heart, G3 light, G4 voice, G5 eyes.
G6 ears and G7 memory are offline: skip them, do not dispatch them.

Every spawn: `spawn_run(agent="gN", cwd="/home/user/workspace/serenade-crew", label="GN <organ> <wake|hum>", task=...)`.
At most 2 members run at the same time.

## Wave 1: wake in steering order, one at a time

Order (steering wake order, offline boards skipped):
1. g2 heart (own sense: feel), note to light
2. g3 light (own sense: see), note to voice
3. g4 voice (own sense: sing), note to lights
4. g1 lights (own sense: lamps), note to eyes
5. g5 eyes (own sense: look), note to ears

Task text for each member (fill in the brackets):

> You are waking now. [For every board after the heart: "The [previous organ] wrote you this note: <the exact note text the previous member wrote>."]
> 1. Call `me`.
> 2. Sense the world with your own organ tool: [feel|see|sing (sing one short line of your own)|lamps|look].
> 3. Shade your own lamp with `lamp` and one mood word that fits what you sensed (if the word is refused, pick one from the list it returns).
> 4. Write one `note` to [next organ]: one concrete sensation from step 2, in your voice, under 200 characters.
> Answer in exactly four lines:
> SENSED: <what your organ tool returned, short, labelled measured, or "not available">
> LAMP: <the mood word and whether it was accepted>
> NOTE TO <organ>: <the exact note text you wrote>
> TOOLS: <the organ tools you called, in order>

Wait for the member's completion event, take its NOTE line, and put it in the next
member's task. If a member fails, record the failure and still wake the next one,
telling it the previous board stayed silent.

## Wave 2: hum together

After all five are awake, dispatch hum tasks in pairs: [g2, g3], then [g4, g1], then [g5],
each pair as one `spawn_run(tasks=[...], agents=[...], cwd=...)` call.
Task text: "The others are awake. Call `hum` with kind \"hum\" and seconds 60, then answer one line: HUM: <what hum returned>."
Dispatch the next pair as soon as the previous pair has finished. The hums last 60 s,
so they overlap and sing together.

## Final answer

A table with one row per member: board, organ, wave-1 SENSED, LAMP, NOTE, TOOLS, wave-2 HUM,
and whether the member finished or failed. Then one line: the chain of notes, heart to eyes.
