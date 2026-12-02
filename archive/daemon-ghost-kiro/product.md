# DAEMON — product steering
DAEMON is an online multiplayer horror game played against real hardware: 7 Intel Galileo boards
(discontinued 2017, resurrected) in a dark warehouse aisle. A Kiro agent — the ghost — moves by writing
programs ("spells") onto the boards, token by token. Every token is light. The crowd, one camera each,
must catch it before it reaches the HOST board.

Non-negotiable rules (owner approved, Nov 30 2026): see DESIGN.md "OUR RULES" and server/game.js RULES.
Fairness is a contract, not a vibe: every rule that keeps the ghost catchable is a property test in test/.
Never fake hardware: if a board is simulated, the UI and logs must say so.
