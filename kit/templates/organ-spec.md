# Give <board> an organ: <organ> — requirements (EARS)

Each requirement names the test or measurement that holds it. Write the test first, then make it pass.

## Sense or act
1. WHEN <event the organ senses, e.g. a hand passes within 60 mm>, THE SYSTEM SHALL <what the app sees>. *(test: …)*
2. WHILE <state>, THE SYSTEM SHALL <continuous behaviour, e.g. breathe the strip at the spring's pace>. *(test: …)*

## Fail safe
3. IF the host sends nothing for <hold> s, THEN the board SHALL fade its lights out. *(kit test: watchdog fade)*
4. IF the sensor does not answer, THEN the board SHALL keep running and report `sensor: {error}` in /status. *(measured: …)*
5. THE SYSTEM SHALL say in every report which boards are real and which are simulated. *(…)*

## Prove it on the real board
6. WHEN <organ> is installed, `board_see` / `board_sense` SHALL show <expected value>, checked by eye or camera on <date>. *(measured)*
