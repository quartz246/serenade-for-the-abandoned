# Why it matters

This is the one text we use everywhere. It goes word for word at the top of the README, as the /kit/ lede and in the Devpost story. When you paste it, also fix `README.md:12-13` and `:39` and `kit/README.md:27`, `:38` and `:98`: no page may claim Raspberry Pi, Edison or BeagleBone support, "about 15 minutes" or "Intel deleted it". Keep [1]–[3] only where the Sources list is shown; on /kit/, link each fact to its source. A short form is used as the video captions at 5–14 s. Change it here first, then copy it.

## Tagline

**Dead 2013 computers are the bodies of Kiro agents: a wind-up spring decides how long they live, one board sings through its serial port, and Kiro Crew conducts them.**

## Block (89 words)

In 2013 Intel pledged 50,000 Galileos to 1,000 universities; it ended the board in 2017 [1]. Intel's firmware link now answers 403; the kit fetches the Internet Archive copy and checks its md5 [2]. In 2022 the world produced 62 million tonnes of e-waste; 22.3% was documented as recycled [3]. Galileo first: the kit revived board 7 from factory firmware in 12 minutes (measured; SD card ready, one step by hand). The kit is for anyone with an old board in a drawer (labs, schools, makers) and the person they look after.

## Video captions (5–14 s, two lines, at most 60 characters each)

```
2013: Intel pledged 50,000 Galileos to 1,000 universities.
2017: discontinued. Its firmware download: Access Denied.
```

## Sources

All links were opened on Dec 3 2026.

**[1] 50,000 Galileos pledged in 2013; the board ended in 2017**
- Arduino blog, Oct 3 2013: "Intel Corporation CEO Brian Krzanich announced a large-scale donation of 50,000 Intel® Galileo boards to be given to 1,000 universities worldwide over the next 18 months."
  https://blog.arduino.cc/2013/10/03/massimo-banzi-reveals-an-exciting-new-product-and-collaboration-with-intel/
- Intel's discontinued-products page, as kept by the Internet Archive (Jan 11 2019): "Intel will support last time orders of the products through September 16, 2017, and will fulfill those orders through December 16, 2017. There are no further software releases planned for the Intel Galileo or Intel Edison platforms."
  https://web.archive.org/web/20190111045834/https://software.intel.com/en-us/iot/hardware/discontinued
- Hackaday, Jun 19 2017, "Intel Discontinues Joule, Galileo, And Edison Product Lines": "the last will have shipped by the end of 2017."
  https://hackaday.com/2017/06/19/intel-discontinues-joule-galileo-and-edison-product-lines/
- Intel's product page for the Galileo board: launch date Q4'13, marketing status Discontinued.
  https://www.intel.com/content/www/us/en/products/sku/78919/intel-galileo-board/specifications.html

**[2] The firmware link answers 403; the kit uses the Internet Archive copy and checks its md5** (measured Dec 3 2026, 15:57 MST; re-checked 16:31 MST from this machine and from a second network)
- Intel's link answers HTTP 403 with the message "Access Denied":
  https://downloadmirror.intel.com/26417/eng/intelgalileofirmwareupdater-1.1.0-linux.zip
- The Internet Archive copy answers HTTP 200 (9,857,514 bytes). The firmware capsule inside it has md5 `edb4432b2d8693d53fabf5950544a597`, the value the kit checks:
  http://web.archive.org/web/20220316083520id_/https://downloadmirror.intel.com/26417/eng/intelgalileofirmwareupdater-1.1.0-linux.zip
- In this repo, `kit/scripts/get-capsule.sh` fetches that copy and does not save a capsule whose md5 differs. `kit/scripts/flash.sh` checks the md5 again on the board before it writes the firmware.

**[3] 62 million tonnes of e-waste in 2022, 22.3% documented as recycled** (Global E-waste Monitor 2024, by ITU and UNITAR)
- "A record 62 million tonnes (Mt) of e-waste was produced in 2022" and "less than one quarter (22.3%) of the year's e-waste mass was documented as having been properly collected and recycled in 2022".
  https://ewastemonitor.info/the-global-e-waste-monitor-2024/
- The same text is in UNITAR's press release of Mar 20 2024:
  https://unitar.org/about/news-stories/press/global-e-waste-monitor-2024-electronic-waste-rising-five-times-faster-documented-e-waste-recycling
- ITU, Apr 8 2024: "The world generated 62 million tonnes of electronic waste in just one year and recycled way too little, UN agencies warn".
  https://www.itu.int/hub/2024/04/the-world-generated-62-million-tonnes-of-electronic-waste-in-just-one-year-and-recycled-way-too-little-un-agencies-warn/

## Our own number

**Board 7 in 12 minutes** (measured Dec 2 2026). The kit's own scripts took board 7 from factory firmware 732 to firmware 1.1.0, Linux from its SD card, key-only SSH and the kit's board program running. One step was done by hand: over USB, telling the factory board to ask the network for an address (DHCP), because it never asked by itself. `flash.sh` now includes that step (`KIT_TTY`, `flash.sh:14-20`, added after the run in commit 2a08a98); it has not yet run on a board. Record: `kit/README.md`, section "What is measured", and commit 2a08a98.

The SD card was already written with Intel's iot-devkit image (`kit/README.md:32`); writing it is not in the 12 minutes. Board 7 is not running on the rack yet: the live hub has never seen it (Dec 3, 16:27 MST).

For the person they look after: `kit/recipes/pillbox.json`, proven in the simulator only; no recipe has run on a real board yet.

## What the tagline rests on

- **Bodies of Kiro agents:** each board has its own Kiro agent in `.kiro/agents/` (`g1.json` to `g7.json`), limited to its own board's organs through the organs MCP server; Kiro Crew runs use them. In the live show one Kiro agent, `serenade-voice`, writes every board's note and part, and the `eyes` agent reads the camera photo. If a `serenade-voice` call fails, that call falls back to Claude; every call is logged with its provider in `data/agent_calls.jsonl` (`server/serenade-ai.js`). Measured: 24 of 24 logged calls ran on Kiro (Dec 2 23:30 – Dec 3 11:29 MST).
- **The spring:** `server/heart.js` models a wind-up spring that runs down from full in 180 s (`runDownSeconds` in `.kiro/steering/serenade.md`). Turning the music box's key winds it while G2's distance sensor sees the arm move (`server/heart-server.js:203-205`); the Wind key on the page winds the same spring (`:240-245`). The boards fall asleep in the order the steering file sets. In the live show, winding wakes them again from commit a0d7cf1 (Dec 3 16:10 MST), live after the 18:45 restart.
- **Sings through its serial port:** board 4 has no sound card. It plays 1-bit audio out of its serial (UART) jack. The first test was `tools/uart-audio.py`, a waltz played on board 4 (commit 9e8247f, Dec 2 14:37 MST). `tools/board-say.sh` plays any audio file through the jack, turned into 1-bit by `tools/sd1bit.c` (commits 39a9811 and 0693b04, Dec 2 14:49 and 14:52 MST). The voice organ's `sing` tool calls `board-say.sh` (`kit/host/organsd.cjs`); g4 sang for 1.5 s this way in the Crew run. The live page's voices do not use the jack.
- **Kiro Crew conducts them:** in recorded runs (`tools/crew-run.sh`), not in the live chain. In `data/crew-runs/20261203T074531Z` (Dec 3 00:45 MST; exit 0, 211.8 s, 4.31 credits) the crew-conductor agent started g2, g3, g4, g1 and g5 one at a time, in the steering file's wake order. Each called its own organ tool and wrote a note to the next (G5's camera returned "not available": none was wired). Then all five hummed together. Concerts: `data/play/crew-concert*`.
