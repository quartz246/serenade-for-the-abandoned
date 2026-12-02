# Wiring diagrams (submission material)

One diagram per board, in wake order as they get built. Each has its HTML source next to the PNG.
Render a source: `google-chrome --headless=new --screenshot=OUT.png --window-size=W,H file://$PWD/SRC.html`

| File | Board / sense | What it shows |
|---|---|---|
| g1-lights-board-pins.png | G1 Lights | Which Galileo holes: D11 data (green), D13 clock (yellow), GND (black) |
| g1-lights-hookup.png (+ .html) | G1 Lights | Strip plug → matching plug → bare ends → jumper → board; red taped |
| jumper-types.png (+ .html) | all | Male/female jumper types and the G1 hookup |
| g2-heart.png (+ .html) | G2 Heart | VL53L0X distance sensor at the wind key: VIN→3.3V, GND→GND, SCL→SCL, SDA→SDA |

Board photo: galileo-gen1.jpg (same photo as media/wiring/board.jpg).
G1 wiring confirmed working by the owner on Dec 1 (first 21 LEDs lit). G2: not wired yet.

Full build book (all boards, steps, case CAD, 3D): docs/build/index.html, hosted at kiro.viaboxwarehouse.com/build/
| g4-voice-chain.png (+ .html) | G4 Voice | Board USB HOST -> adapter(s) -> USB sound card -> aux -> speaker (clean sound) |
