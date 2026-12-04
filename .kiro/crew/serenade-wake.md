# Crew run: wake the boards, pass the notes, hum together

Conductor: `crew-conductor` (.kiro/agents/crew-conductor.json).
Members: the board agents named below (.kiro/agents/gN.json). Each member runs the
organs MCP server (kit/host/organs-mcp.cjs) with BOARD=N, so it can reach only its
own organs: me, lamp, say, note, hum and its own sense.

Members for this run, in wake order: {{MEMBERS}}
{{MEMBERS_NOTE}}
Conduct exactly these members. Do not dispatch any other board and do not add one.

Every spawn: `spawn_run(agent="gN", cwd="/home/user/kaggle/kiroween/daemon", label="GN <organ> <wake|hum>", task=...)`.
At most 2 members run at the same time.

## Wave 1: wake in steering order, one at a time

Wake the members in the order given above, one at a time. Each member's note goes to the next member in the list
(the last member writes its note to the first one's organ, or to "the room" if it is alone). Each member's own sense
tool is the one for its organ: heart feel, light see, voice sing (one short line of its own), lights lamps, eyes look,
ears listen, memory recall.

Task text for each member (fill in the brackets):

> You are waking now. [For every board after the heart: "The [previous organ] wrote you this note: <the exact note text the previous member wrote>."]
> 1. Call `me`.
> 2. Sense the world with your own organ tool: [feel|see|sing (sing one short line of your own)|lamps|look|listen|recall].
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

After all members are awake, dispatch hum tasks in pairs taken in the same order (first two, next two, and so on; the last one alone if the count is odd),
each pair as one `spawn_run(tasks=[...], agents=[...], cwd=...)` call.
Task text: "The others are awake. Call `hum` with kind \"hum\" and seconds 60, then answer one line: HUM: <what hum returned>."
Dispatch the next pair as soon as the previous pair has finished. The hums last 60 s,
so they overlap and sing together.

## Final answer

A table with one row per member: board, organ, wave-1 SENSED, LAMP, NOTE, TOOLS, wave-2 HUM,
and whether the member finished or failed. Then one line: the chain of notes, in wake order.
