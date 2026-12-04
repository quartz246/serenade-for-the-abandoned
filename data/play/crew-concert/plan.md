# The boards' concert

Six board agents write their own parts for a concert with a real music box. Dispatch ALL SIX at once, in ONE spawn_run call:
spawn_run(tasks=[...six tasks...], agents=["g1","g2","g3","g4","g5","g6"], cwd="/home/user/workspace/serenade-crew"). g7 is not on the rack. Members do not call tools.

First, before dispatching, give each board exactly one different job, matched to its nature (g1 lights is the boss, g2 heart, g3 light, g4 voice, g5 eyes, g6 ears), and choose the order they join (start each task with "You join Nth." where N is the board's place, 1 to 6):
- bass: the deep root under everything
- floor: the low root, warm and close
- fifth: the open fifth in the middle
- lead: the root up high, the clearest hum
- third: the third up high: the colour of each chord, happy or sad
- descant: the high fifth floating on top

Task for g2..g6 (fill in the brackets): "You join Nth. You are board N, the [organ]. Concert part, no tools. Job: [job] ([what it means]): you hold that tone of every chord while the boards join one by one, then all sing, humming and "ah" taking turns. Make it yours (your nature, your colour). Answer one line: PART: {"vowel":"hum|oo","lights":{"major":{"color":"#rrggbb","level":0-1,"pattern":"steady|pulse|breathe|flicker|sparkle"},"minor":{...}},"ah":{"color":"#rrggbb","pattern":"..."},"line":"<under 12 words, first person, tender>"}"

Task for g1, the boss: the same, plus: "You are also the boss: pick the harmony. The box's tune in 7 stretches: 0) 0-1.42 s, the box plays G#5 F#6 F6 F#5; chords that fit: G#, G#m | 1) 1.42-3.34 s, the box plays A#5 E7 D#7 B4; chords that fit: B, G#m | 2) 3.34-4.9 s, the box plays D#5 B5 F#6; chords that fit: B, G#m, F#m | 3) 4.9-6.4 s, the box plays D7 D#7 B5; chords that fit: B, G#m | 4) 6.4-7.76 s, the box plays B5 A#5 C#7 B6; chords that fit: C#, C#m | 5) 7.76-9.1 s, the box plays F#6 B5 F6 E6 F#5; chords that fit: G#m, B | 6) 9.1-10.54 s, the box plays C#6 A#5; chords that fit: F#, C#m. Pick one chord per stretch from its list, a gentle lullaby (the first fits best). Answer first CHORDS: [7 chords], then your PART line."

Final answer: one word, DONE, or which member failed.
