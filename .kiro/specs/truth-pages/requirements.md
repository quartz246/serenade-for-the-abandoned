# Truth pages: requirements (EARS)

- R1. The build book (`/build/`) shall name board 3's organ "Light" and describe it as the second VL53L0X's ambient-light reading (light level and candle flicker), in the board table, step list, parts list and wake-order line.
- R2. The build book shall say board 4's voice plays through the Galileo's serial jack as 1-bit audio, and shall not mention a USB speaker.
- R3. The build book shall say the eyes and ears are the phone's camera and microphone, and shall not say a USB webcam or USB mic is planned for them.
- R4. The build book shall keep its layout and its measured / inferred / not checked labels. Claims that were not checked stay labelled "not checked".
- R5. `/minds/` shall show the number of boards from `boards.length` in the `api/boards` response, and no hard-coded count.
- R6. `/live/` shall state the reading rate that the sensor rig measures (about 25 per second).
- R7. The pages `heart-setup.html` and `wiring-video.html` shall live in `web/mystery/archive/old-pages/`, and no page shall link to their old paths.
- R8. The change shall not touch `web/mystery/serenade/` or `web/mystery/index.html`.
