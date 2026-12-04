# Concert engine — requirements

The owner winds his own music box; the six boards listen and play along with it like a small orchestra, live, in step,
building up each time the tune comes round, and stop with it. Nothing is prepared in advance: every decision comes from
what is heard. Kiro agents can read the concert and steer it while it plays.

- **R1 Listen.** The box's notes are heard live (basic-pitch, `tools/notes-worker.py`) from short pieces of sound (2.5 s)
  sent by the phone (`/ears/` Live concert) or fed by the rehearsal.
- **R2 Understand.** From the heard notes alone: the beat, the bar (3 or 4), the key, and the box's own loop (a music box
  repeats its tune exactly) — the loop found within about one and a half times round.
- **R3 Follow.** The boards follow the box's clock (where it is in its tune and how fast it goes), including the spring
  running down; they stop on a held final chord when the box stops.
- **R4 Play like an orchestra.** Each loop is arranged from the heard tune: string section (3 voice-led voices), bass, the
  violin singing the tune's long notes, a flute counter-melody, an inner voice and a trumpet; chords fitted per bar to what
  the box plays; the concert builds up loop by loop (soft → melody → counter → tutti → breath → grand …), waltz texture in
  3/4; hall reverb; each board's lamp follows its own instrument.
- **R5 No stops.** From the first board on, the boards' sound never stops until the box does.
- **R6 In step.** At a steady speed, at least 90% of the violin's notes start within 50 ms of the box's note.
  While the spring runs down, at least 70% per block.
- **R7 On time.** Every block reaches the phone before it is due (no block starts late on the phone).
- **R8 Steerable.** Kiro agents read `concert_status` and steer with `concert_steer` (section, intensity, style, mute,
  end) through the kit MCP server; changes apply from the next block.
- **R9 Test ground.** `/ears/` "Rehearse live" runs the exact engine in simulated real time on a recording (optionally
  with the spring running down) and reports what was heard, the sections, in-step per block, gaps and late blocks.
- **R10 Feel.** The owner says the feel he wants in plain words ("tender and sad", "grand and joyful", "a quiet lullaby,
  no trumpet"); a Kiro agent turns the words into the concert's settings (see design: feel), shown back to him; rehearsals
  and the live concert play with that feel.
- **R11 Each time different.** Every rehearsal varies (the build-up order, voicings, counter-melody choices, waltz or
  legato per section) from a seed, while staying in step with the box; the same seed + feel + recording plays the same
  concert again ("Same again").
- **R12 Rehearse plays as it goes.** Pressing Rehearse starts the sound within a few seconds and the owner hears the
  rehearsal (box + boards, the same mix as today) while it is being made, not after it is all done; it never stalls,
  because the engine builds faster than real time. The report appears when it ends.
- **R13 Concert styles.** The owner picks a style — classical, jazz, pop (modern), ambient, cinematic — on the page, or
  his words pick it ("jazzy", "modern", "like a movie"); the style sets the chord vocabulary, the rhythm and texture, the
  instruments, percussion (synthesized in code for pop, jazz and cinematic) and the hall; styles sound clearly different.
- **R14 See inside.** During a live concert or a rehearsal, the page shows what each board is doing (its instrument,
  state, level, lamp) and what the engine is doing and why (what it heard, beat, key, loop search, sections, blocks,
  render times, strip calls), and the engine keeps a session log for later.
