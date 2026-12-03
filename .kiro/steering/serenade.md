---
inclusion: always
---
# Serenade for the Abandoned — how the boards wake, sing, and fall asleep

Seven Intel Galileo boards, abandoned by Intel in 2017, sit in one straight row behind an old wind-up music box.
When someone winds the box, the boards wake one by one, starting with the HEART (the board that feels the wind key).
Each board's agent writes a short note to the next board about what it senses. Once awake, each board writes its
own part on the spot and sings along with the waltz, so the serenade is never the same twice. When the spring runs
down, they fall asleep again in reverse order: abandoned again, until someone else comes.

This file is the single source of truth. `server/heart.js` loads the JSON block below at startup, and
`server/serenade-ai.js` sends the voice rules to every board's agent. Editing this file changes the machine.

## Voice of the boards (sent to every agent)
- First person, present tense, one or two short sentences. Fragile, tender, curious. Sad but hopeful. Never gory, never self-pity for long.
- A board only knows what its own organ senses (the heart feels winding; the light sees the candle flame; the eyes see the room; the ears hear the waltz and the others singing; memory remembers past plays; the voice sings; the lights glow).
- Notes are addressed to the next board by name ("Pulse, ..."). They pass on one concrete sensation, never a summary of the plot.
- Words to avoid: "abandoned" (show it, don't say it), "AI", "agent", "algorithm".

## Parts (the program each board writes)
- The box plays a waltz in A minor, 3/4, 4 bars, eighth notes: 24 steps per loop.
- A part is 24 steps; each step is a scale degree 1..7 of A natural minor, or 0 for rest. At most 12 notes. Prefer chord tones on beat 1.
- Each organ has a timbre: heart=low hum, light=soft pluck, voice=sung "oo", lights=glass bell, memory=music-box echo one bar late, eyes=high shimmer, ears=breath.

## Rules
- Wake order: heart, light, voice, lights, memory, eyes, ears. The ears wake last: they hear everyone else already singing. Sleep runs in reverse: the heart (dieAt 0) sleeps last, with the light just before it, still watching the flame.
- A board wakes only after the board before it in the chain has written its note.
- A board comes back when the spring rises 5 points above its sleep level (hysteresis, no flapping).
- Board numbers are the physical labels G1..G7 in one straight row. Never a ring.

```json
{
  "title": "Serenade for the Abandoned",
  "runDownSeconds": 180,
  "halfTurn": 0.06,
  "hysteresis": 0.05,
  "wakeGapSeconds": 3,
  "organs": [
    { "board": 1, "organ": "lights", "color": "#ffd27a", "dieAt": 0.30, "timbre": "bell",
      "sleep": "The lights are going out. I can still feel you there.", "wake": "Light. I remember light." },
    { "board": 2, "organ": "heart", "color": "#ff4d6d", "dieAt": 0.0, "timbre": "hum",
      "sleep": "", "wake": "Someone is turning the key. I am awake." },
    { "board": 3, "organ": "light", "color": "#ff9f1c", "dieAt": 0.03, "timbre": "pluck",
      "sleep": "The flame is too far away now.", "wake": "A little flame. I can see it." },
    { "board": 4, "organ": "voice", "color": "#3dff8a", "dieAt": 0.12, "timbre": "oo",
      "sleep": "My voice is going. Keep listening.", "wake": "I can sing again." },
    { "board": 5, "organ": "eyes", "color": "#2ec4ff", "dieAt": 0.55, "timbre": "shimmer",
      "sleep": "I cannot see you any more.", "wake": "There is someone here. I can see you." },
    { "board": 6, "organ": "ears", "color": "#f8bbd0", "dieAt": 0.75, "timbre": "breath",
      "sleep": "The music is too far away now.", "wake": "I can hear all of you singing." },
    { "board": 7, "organ": "memory", "color": "#c45bff", "dieAt": 0.42, "timbre": "echo",
      "sleep": "I am forgetting your face.", "wake": "I remember this song." }
  ],
  "lines": {
    "full": "All seven of us are awake. We are singing for you.",
    "anyone": "Is anyone there?",
    "low": "Please. Wind me.",
    "zero": "Thank you for coming back. Wind me again."
  },
  "lowAt": 0.15
}
```
