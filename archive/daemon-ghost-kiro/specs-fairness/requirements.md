# Fairness contract — requirements (EARS)
The ghost is a strong agent playing to win. These rules keep it catchable. Each has a test in test/game.test.js.

1. WHEN the ghost jumps, THE SYSTEM SHALL have shown at least `minSpell` (20) tokens of light on the board it left (>= 8 s at 0.4 s/token).
2. THE SYSTEM SHALL emit at most one token per 0.4 s per board.
3. WHEN the ghost reaches the host, THE SYSTEM SHALL have seen it visit all 6 other boards along an open route of the level.
4. THE SYSTEM SHALL give every board exactly 2 witness cameras, and SHALL send a flicker only to the seats whose camera sees that board.
5. WHEN the crowd fires at the ghost's board, THE SYSTEM SHALL end the night as a crowd win.
6. WHEN the crowd misses, THE SYSTEM SHALL darken that board and its camera for the real reboot time, and the gun SHALL need 60 s to recharge.
7. THE SYSTEM SHALL NOT let the ghost jump onto a dark board.
8. WHEN no token is written for 10 s, THE SYSTEM SHALL drag the ghost back one board.
9. WHILE a meeting runs, THE SYSTEM SHALL emit no tokens and SHALL NOT count silence.
