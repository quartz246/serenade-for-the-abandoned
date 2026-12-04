# Third-party notices, pre-existing work and music

Serenade for the Abandoned is released under the MIT License (see `LICENSE`). That covers the code and media we made. This file covers everything else:

- what other people made;
- the license each piece carries;
- how we checked it.

It also gives the pre-existing-work disclosure that the Kiroween rules ask for, and the state of the music.

Last checked: Dec 3 2026. Times are UTC-7, as in the git log. Each fact is labelled with how we know it:
- **measured**: read from a file, an installed package's metadata, a hash, a font's name table, a photo's EXIF data, or the project's own license page;
- **inferred**: reasoned from the evidence named next to it;
- **not checked**: we have not looked.

---

## 1. Shipped in this repository

These files are in git now, or sit in folders that the working-tree `.gitignore` (not committed yet, Dec 3) lets in. Commit that `.gitignore` before any `git add`: HEAD's version would let in `tts/*.onnx`, `tts/.venv/`, `data/models/`, `data/play/**/*.wav`, the room photos in `data/eyes/` and most of `media/`.

### Fonts

| Font | Files | Version | Copyright | License |
|---|---|---|---|---|
| IBM Plex Mono Regular | `web/mystery/fonts/plex400.woff2`, `web/predict/fonts/plex400.woff2`, `web/solo/fonts/plex400.woff2` | 2.3 | © 2017 IBM Corp., Reserved Font Name "Plex" | SIL Open Font License 1.1 |
| IBM Plex Mono SemiBold | the same three folders, `plex600.woff2` | 2.3 | © 2017 IBM Corp., Reserved Font Name "Plex" | SIL Open Font License 1.1 |
| VT323 Regular | the same three folders, `vt323.woff2` | 2.000 | © 2011 The VT323 Project Authors | SIL Open Font License 1.1 |

- **Measured:**
  - Each font's name table gives a copyright line, the version and the license URL (scripts.sil.org/OFL). The Plex files read "Copyright 2017 IBM Corp. All rights reserved."; the Reserved Font Name "Plex" comes from google/fonts `ofl/ibmplexmono/OFL.txt`.
  - The three folders hold byte-identical copies (same SHA-256).
  - No stylesheet under `web/mystery/` uses `web/mystery/fonts/` (grep). `web/predict/` and `web/solo/` do.
- The full license text is in Appendix C. No `OFL.txt` sits next to the font files yet.

### Code

| What | Where | Who made it | License | How we know |
|---|---|---|---|---|
| three.js r160: `three.module.js`, `OrbitControls.js`, `STLLoader.js` | `docs/build/vendor/`; the same three files in `web/mystery/build/vendor/` (not yet committed) | the three.js authors (npm package `three` 0.160.0, unmodified) | MIT, © 2010-2023 three.js authors (Appendix B) | measured: SHA-256 equal to the files in three@0.160.0 |
| VL53L0X distance-sensor driver | `kit/board/vl53l0x.js` | our Node 4 port of the init and continuous-ranging sequence of Pololu's `vl53l0x-arduino`, which Pololu based on ST's VL53L0X API (STSW-IMG005) | MIT (© 2017-2022 Pololu Corporation), plus BSD-3-Clause (© 2016 STMicroelectronics International N.V.) for the parts derived from ST's API (Appendix A) | measured: line 2 of the file names the source; the license text is from Pololu's repository |

`vl53l0x.js` names its source and license, but it carries no copyright line of its own, and ST's license asks that source copies keep its notice. Appendix A gives the full notice.

To do (through Kiro, per the build rule): add to the file header "Copyright (c) 2017-2022 Pololu Corporation (MIT); portions (c) 2016 STMicroelectronics International N.V. (BSD-3-Clause). Full notice: THIRD_PARTY.md, Appendix A."

### Images

| What | Where | Who made it | License | How we know |
|---|---|---|---|---|
| Photo of an Intel Galileo Gen 1 board | `docs/diagrams/galileo-gen1.jpg` (1920×1366) | Ordercrazy: "Embedded World 2014 Intel Galileo.jpg", Wikimedia Commons, 27 Feb 2014 | CC0 1.0 (public domain) | measured: the EXIF reads "WIKIPEDIA BENUTZER:ORDERCRAZY" and "CC:Zero Public Domain"; the Commons page agrees |

The same photo is the base of these wiring diagrams:
- `g1-lights-board-pins.png` and `g2-heart.png` in `docs/diagrams/` and `docs/build/img/`;
- the same two files in `web/mystery/build/img/` (not yet committed);
- `web/mystery/wiring.png`, which is byte-identical to `g1-lights-board-pins.png`.

All other diagrams, renders and photos in the repository are ours.

### Sound made with a third-party model

| Files | How they were made | License of the model | How we know |
|---|---|---|---|
| `web/mystery/play/eyes.wav`, `heart.wav`, `light.wav`, `lights.wav`, `voice.wav`, `together.wav` (14.94 s each), and `call-and-answer.wav` | We generated them with Meta's MusicGen-Melody (`facebook/musicgen-melody`) through `tools/play-along.py` (not yet committed). `call-and-answer.wav` is `box.wav`, then 0.4 s of silence, then `together.wav`, each rescaled to a 0.8 peak. | Model weights: CC-BY-NC-4.0. Code: MIT. The model card gives no separate terms for generated audio. | measured: `tools/play-along.py` lines 23-24, the text of the /play/ page, the model card, and a waveform comparison of `call-and-answer.wav` against `box.wav` and `together.wav` (same waveforms after gain, cosine 1.000) |

These seven files also follow the music box's melody. See 5.2.

The model card also says: "The primary use of MusicGen is research on AI-based music generation", and the model "should not be used on downstream applications without further risk evaluation and mitigation."
- Decision pending (owner): keep or remove the six MusicGen files on /play/ (and `call-and-answer.wav`, which contains one of them).

### An idea we follow (no code copied)

`kit/board/agentd.js` runs the loop of mini-swe-agent (MIT, © 2025 Kilian A. Lieret and Carlos E. Jimenez). It sends one shell command per step and ends with the same finish line, `COMPLETE_TASK_AND_SUBMIT_FINAL_OUTPUT`. The file is our own ES5 code for Node 4. Inferred: it shares the loop and that one string, and no mini-swe-agent code.

---

## 2. Not shipped: installed or fetched during setup

### npm

The only npm dependency is `ws` 8.23.1 (MIT; © Einar Otto Stangvik, Arnout Kazemier, Luigi Pinca and contributors). Measured from `package.json`, `package-lock.json` and `node_modules/ws`. `npm install` fetches it; `node_modules/` is not in git.

### Python workers

The repository has no requirements files yet. Versions and licenses below are measured from each package's installed metadata.

| Worker | What it does | Main packages (version, license) | Packages in its environment |
|---|---|---|---|
| `tools/ears-worker.py` | speech to text | faster-whisper 1.2.1 (MIT), CTranslate2 4.9.1 (MIT), onnxruntime 1.32.0 (MIT), huggingface_hub 2.5.0 (Apache-2.0), tokenizers 0.23.3 (Apache-2.0), PyAV 19.0.2 (BSD-3-Clause), NumPy 2.5.5 (BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0) | 24 |
| `tools/notes-worker.py` | notes from audio (key and tempo are worked out from these notes in `server/scene.js`, `tools/hum-along.mjs` and `tools/concert_engine.py`) | basic-pitch 0.4.0 (Apache-2.0, © 2022 Spotify AB), onnxruntime 1.32.0 (MIT), librosa 0.11.0 (ISC), resampy 0.4.2 (ISC), pretty_midi 0.2.11.post0 (MIT), mir_eval 0.8.2 (MIT), SciPy 1.17.1 (BSD-3-Clause), soundfile 0.14.0 (BSD-3-Clause), soxr 1.2.0 (LGPL-2.1-or-later) | 63 |
| `tools/violin-worker.py` with `tools/concert_engine.py` | the boards' instruments and the live concert engine | DDSP 3.7.0 (Apache-2.0), TensorFlow 2.15.1 (Apache-2.0), TensorFlow Probability 0.23.0 (Apache-2.0), gin-config 0.5.0 (Apache-2.0), librosa 0.11.0 (ISC), PyAV 18.1.1 (BSD-3-Clause), soundfile 0.14.0, SciPy 1.17.1, NumPy 1.26.4; NVIDIA CUDA libraries (NVIDIA's proprietary license) | 142 |
| `tools/play-along.py`, plus the mixing steps of `tools/hum-along.mjs`, `concert.mjs`, `crew-concert.sh` and `tune-lab.mjs` | MusicGen parts; WAV and MP3 mixing | Transformers 5.25.1 (Apache-2.0), PyTorch 2.11.0 (BSD-3-Clause), torchaudio 2.11.0 (BSD), librosa 1.0.1 (ISC), PyAV 19.0.2 (BSD-3-Clause), SciPy 1.18.1, soundfile 0.14.0, NumPy 2.5.5; NVIDIA CUDA libraries (proprietary) | 85 |
| the voice fallback in `server/tts.js`, and board 4's voice in `kit/host/organsd.cjs` | text to speech | piper-tts 1.8.0 (GPL-3.0-or-later; from OHF-Voice/piper1-gpl; embeds espeak-ng), onnxruntime 1.32.0 (MIT) | 8 (in `tts/.venv/`) |

We run Piper as a separate program (`spawn`) and do not ship it.

### Models

| Model | Used for | Where it comes from | License | How we know |
|---|---|---|---|---|
| Piper voice `en_US-libritts_r-medium` (904 speakers) | the voice fallback; board 4's voice | huggingface.co/rhasspy/piper-voices. Our copy is byte-identical to the published file (SHA-256 `10bb85e0…13195`). | See the note below the table. | measured |
| `Systran/faster-whisper-small.en`, revision `d1d751a5` | the ears worker (its default model) | Hugging Face | MIT on Systran's model card. It is a conversion of OpenAI's whisper-small.en, whose code and weights OpenAI releases under MIT; the openai/whisper-small.en card on Hugging Face says Apache-2.0. | measured |
| basic-pitch ICASSP 2022 model (`nmp.onnx`) | the notes worker | inside the basic-pitch package | Apache-2.0 | measured for the package; that the onnx copy is the one used is inferred from the installed runtimes |
| DDSP `solo_violin` (ckpt-40000); `solo_flute`, `solo_flute2`, `solo_trumpet`, `solo_tenor_saxophone` (ckpt-20000) | the boards' instruments (278 MB in `data/models/`, not in git) | Google Magenta's public bucket `gs://ddsp/models/timbre_transfer_colab/2021-07-08/`, which the official DDSP timbre-transfer Colab loads | We found no license published for the checkpoints themselves. The DDSP library (© 2019 Google LLC) and that Colab (© 2021 Google LLC) are Apache-2.0. Training data: not checked. | measured, except the checkpoint license (not found) |
| `facebook/musicgen-melody`, revision `68d653a9` | `tools/play-along.py` only, offline (it made the six parts in section 1; `call-and-answer.wav` joins `box.wav` and `together.wav`) | Hugging Face | weights CC-BY-NC-4.0; code MIT | measured from the model card |

**The Piper voice's license chain (measured from the model cards and Piper's licensing pages):**
- The voice's own MODEL_CARD names its dataset: LibriTTS-R (openslr.org/141), licensed CC BY 4.0.
  - The card also says "Fine-tuned from English lessac medium on train-clean-360."
- The lessac voice was trained from scratch on the Lessac Blizzard 2013 corpus. That corpus's license allows "Research Purposes" only and excludes any commercial purpose.
- Piper itself:
  - "makes no license grant of its own over voice models";
  - leaves open whether a trained voice is a derivative of its recordings;
  - leaves every voice fine-tuned from lessac off its commercial-use list, naming this one.
- CC BY 4.0 credit for LibriTTS-R: Y. Koizumi, H. Zen, S. Karita, Y. Ding, K. Yatabe, N. Morioka, M. Bacchiani, Y. Zhang, W. Han and A. Bapna, "LibriTTS-R: A Restored Multi-Speaker Text-to-Speech Corpus" (2023).
- Decision pending (owner): keep `en_US-libritts_r-medium` (lessac chain, research-only corpus) or switch board 4 and the fallback to a voice on Piper's commercial-use list.

### On the boards

- **Intel's iot-devkit SD image.**
  - Contents (inferred from our scripts' comments): Yocto Linux with Node.js 4, libmraa, OpenSSH 6.6 and BusyBox.
  - Whoever builds the rig brings the image. No script of ours ships or downloads it; the draft README (`docs/README.next.md`) links Intel's file and an Internet Archive copy (md5 `55962e5e…`).
  - Its license terms: not checked.
- **libmraa** (Eclipse mraa, MIT; measured on GitHub). Our board code uses it for SPI (`kit/board/sk9822.js`, the LED strip) and I2C (`kit/board/vl53l0x.js`) through `require('mraa')`. It comes with the image.
- **Intel Galileo firmware 1.1.0 (`firmware.cap`).** Not shipped.
  - What `kit/scripts/get-capsule.sh` does: it downloads Intel's "Galileo Firmware Updater 1.1.0 (Linux)" zip from the Internet Archive (the capture of downloadmirror.intel.com/26417 made on 2022-03-16). It keeps only `capsules/firmware.cap` and checks that file's MD5, `edb4432b…`.
  - Measured on Dec 3:
    - the archived zip is 9,857,514 bytes;
    - its MD5, `043737eac2aa845978edf962986454ef`, equals the MD5 Intel published for that file;
    - the zip contains no license file.
  - Intel's download page asked people to accept the "Intel Software License Agreement" before downloading (Internet Archive capture of 2019-07-16).
  - Whoever runs the script uses Intel's file under Intel's terms.

### Build tools

These tools made files that we ship. The tools themselves are not shipped.

- **JSCAD:** `@jscad/modeling` 2.12.2 and `@jscad/stl-serializer` 2.1.17 (MIT, © 2017-2021 JSCAD Organization).
  - They run `docs/build/cad/case.cjs`, which writes the case STL files.
  - They are installed outside this repository and are not in `package.json`.
- **puppeteer-core** 25.19.0 (Apache-2.0) with headless Google Chrome. They render the build-book stills (`docs/build/cad/render-stills.mjs`) and the film's frames.
- **FFmpeg**, through imageio-ffmpeg 0.8.1 (BSD-2-Clause) and the libraries bundled with PyAV. Our tools use it to convert and encode audio and video. The licenses of these FFmpeg builds: not checked.

### Web fonts loaded from Google Fonts

The browser loads these from Google Fonts; we do not ship them. Licenses are measured from the `google/fonts` metadata.

| Font | Pages | License |
|---|---|---|
| IM Fell English | `web/mystery/index.html`, `web/mystery/serenade/index.html` | SIL OFL 1.1, © 2007 Igino Marini |
| IM Fell English SC | `web/mystery/index.html` | SIL OFL 1.1, © 2007 Igino Marini |
| Special Elite | `web/mystery/index.html`, `web/mystery/serenade/index.html` | Apache-2.0, Astigmatic |
| VT323 | `web/index.html`, `web/mystery/index.html` | SIL OFL 1.1 |
| IBM Plex Mono | `web/index.html` | SIL OFL 1.1 |

### Services

These are accounts and APIs. None of their code is in this repository.

| Service | What it does here |
|---|---|
| Kiro CLI and Kiro Crew (`kirocrew` 0.14.1), from AWS | **The boards' minds:** each board's agent thinks with Kiro from Dec 2 22:12, and Kiro writes the boards' notes, parts and lines. Kiro Crew's conductor ran a wake chain of the board agents and the Crew concerts (`data/crew-runs/`, `data/play/crew-concert*`). **The builder:** Kiro CLI built the organs layer from the `galileo-organs` spec (Dec 2-3). Since Dec 3 12:11 our rule is that every code change goes through Kiro CLI (`tools/kiro-task.sh`; logs in `docs/kiro-log/`). Up to Dec 3 16:48, every commit after `cdffd56` (12:12, concert-engine code written by hand before the rule) is a Kiro spec, a note on a Kiro run's log (`4d149bc`), or is marked "built by Kiro CLI". Uncommitted edits with no Kiro log include one hub edit (`server/mystery-server.js`, audio byte ranges; origin not checked). |
| another AI coding assistant, from Anthropic | **Wrote:** the code from Nov 30 until Kiro CLI was installed on Dec 2 22:03, and the parts Kiro did not build until Dec 3 12:11. Since then it writes specs, steering and docs, and it reviews and tests. **Fallback:** the hub falls back to Claude when a Kiro call fails, and logs which one answered. **Runtime, not a fallback:** the /kit/ recipe maker (`kit/host/maker.js`, model claude-sonnet-5-5) and the old mystery game's AI (`server/mystery-ai.js`, still served on `/ws`) call another AI coding assistant (`claude -p`) directly. |
| OpenAI text-to-speech API (`gpt-4o-mini-tts`, `server/tts.js`) | The boards' spoken lines through the hub (board 4's own voice organ uses Piper). OpenAI's usage policies require telling listeners the voice is AI-generated. Not done yet: no page under `web/` says so (grep, Dec 3). |
| Google Gemini (`gemini-3.1-flash-live-preview`, voices Kore and Leda) | The film's narration and board lines only. |
| Cloudflare | The public site runs behind it. |

---

## 3. The film (not in this repository)

Describes cut 5. Cut 6 is in progress (its plan, `serenade6/lines.md`, is in the film's folder); re-check this section and 5.2 against the final cut. App-voiced lines bring in OpenAI TTS or the Piper voice (see its license chain), and, if the tune is cleared, a `crew-concert-along.mp3` bed puts the box's sound in the film.

- **Frames:** our own renderer, built with Node, puppeteer-core, headless Chrome and FFmpeg. Its frame-page pattern comes from our own earlier video tool (see section 4).
- **Voices:** in cut 5, all 19 spoken lines (19 of 19) come from Gemini recordings (measured). The voices recorded for them are Kore for narration and Leda for board lines. This is measured for all 19: 5 from `serenade5/gvoice/index.json`, and 14 from byte-identical copies listed in the index.json of earlier voice folders (15 narration lines in Kore, 4 board lines in Leda, model gemini-3.1-flash-live-preview).
- **Music and sound:**
  - our 16-bar A-minor waltz, synthesized in code;
  - a 48 s cut of `web/mystery/play/boards-hum-together.mp3`, which uses the same waltz;
  - sound effects synthesized in code.
- **The real box's sound:** the shot list keeps it muted, or under −30 dB, in filmed shots.
- **Fonts:** IBM Plex Mono and VT323 (OFL).

---

## 4. Pre-existing work

The Kiroween rules say: "Participants may use standard development resources, including frameworks, libraries, starter templates, but must disclose any other pre-existing code or work incorporated into the Project." The Submission Period began on Oct 30 2026 at 9:00 am PT.

**Nothing of our own in this repository was made before the Submission Period.**
- Its first commit, `22d49f8`, was made on Nov 30 2026 at 16:41.
- No file in the project folder, `media/`, `tts/.venv/` and `node_modules/` included, has a modification time before Nov 30 2026 16:35 (measured). Modification times only support the git dates, because copying a file can change them.

**Third-party work made before that date** is listed in sections 1 and 2:
- the fonts;
- three.js;
- the Commons photo (2014);
- the models;
- the one piece of third-party code we adapted, the VL53L0X sequence (Pololu, after ST).

**Our own earlier pieces.** This entry began as other games for the same boards. All of them were made in this repository inside the Submission Period. The table gives dates from `git log`.

| Piece | Built | Where it lives | Used by the Serenade today? |
|---|---|---|---|
| DAEMON, a game against an AI "ghost" written for Kiro over ACP (inferred: it never ran on Kiro; Kiro CLI was installed Dec 2 22:03) | Nov 30 16:41–18:43 | `server/index.js`, `game.js`, `ghost.js`, `bridge.js`, `graph.js`, `mcp-boards.js`; `web/index.html`, `web/app.js`, `web/style.css`; `test/game.test.js`; `PROTOCOL.md`; `boards/arm.sh`, `boards/boards.example.json`; the first `.kiro/settings/mcp.json` and `.kiro/steering/product.md` (both rewritten since) | Its server modules: no; the hub does not import them (measured). Its `boards/boards.json` format is still what the hub, organsd and the board brain read, and `test/game.test.js` still runs in `npm test`. Its Kiro agent, spec, steering and hook moved to `archive/daemon-ghost-kiro/` on Dec 1 22:56, and its README to `archive/README-daemon-ghost.md` at 23:02. `LICENSE` ("DAEMON contributors") and the package name `daemon` date from it. |
| Solo prototype | Nov 30 19:32–20:21 | `server/solo*.js`, `server/funnel.js`, `web/solo/`, `test/solo.test.js` | No, but `test/solo.test.js` still runs in `npm test`. |
| Predict | Nov 30 20:52–21:06 | `server/predict*.js`, `web/predict/`, `tools/baselines*.mjs`, `maps/funnel.json`, `test/predict.test.js` | No, but `test/predict.test.js` still runs in `npm test`. (Fonts: the same three files are first committed in `web/solo/fonts/`, `9773b88` on Nov 30 20:03, and again, byte-identical, in `web/predict/fonts/` and `web/mystery/fonts/`.) |
| Mystery game | Nov 30 23:33 – Dec 1 13:58 | `server/mystery.js`, `mystery-ai.js`, `mystery-server.js`, `tts.js` (Dec 1 00:09); `web/mystery/index.html`, `app.js`, `style.css` | Yes. `server/mystery-server.js` is still the hub: it serves the Serenade (`/heart/ws`), the kit and every page, and still runs the game on `/ws` (measured). `server/tts.js` gives the boards their voices. |
| Hand-written organ program | Dec 1 22:56 – Dec 2 00:48 | `archive/serenade-organ/` | No. It was archived on Dec 2 00:48, when the kit's board program (`kit/board/boardd.js`, written before Kiro was installed) took over. Since Dec 2 23:31, the organs layer that Kiro CLI built (`kit/host/organs*.cjs`, `kit/board/organ`) gives each board its organ tools. |

The Serenade itself begins at commit `e9f1a6d` (Dec 1 22:56).

**Our own work from outside this repository:**
- **The synth code.** `tools/choir-synth.mjs`, `tools/waltz-choir.mjs`, `tools/waltz-dream.mjs` and `tools/box-choir.mjs` copy the music-box and choir synth from our film renderer, and so do the waltz notes in `tools/tune-lab.mjs`. We wrote that renderer for this entry, from Dec 1 2026.
- **The rendering pattern.** That renderer, and DAEMON's explainer renderer (Nov 30, not in git), took their frame-page rendering pattern from the video tool of our own earlier hackathon entry. We wrote that tool on Nov 27–29 2026 (that entry's git log: `cd973de`, Nov 27 19:35, to `a6a0c6b`, Nov 29 13:00): before this project began, but inside the Submission Period. The version named as the source has no music code (measured by grep). Only our videos use that pattern; none of that tool's code is in this repository (inferred from the file headers).
- **The voice tool.** Cut 5's 19 lines were recorded with `live_voice.mjs` from our earlier entry's video tools (Gemini Live through Firebase AI Logic, written Nov 26–27 2026, inside the Submission Period). It is not in this repository.

---

## 5. Music

### 5.1 Ours

- **The 16-bar A-minor waltz** heard in the film and on /play/ is ours. It is a note list written in code (`tools/waltz-choir.mjs` lines 8-12; the same list is in `waltz-dream.mjs`, `tune-lab.mjs` and the film renderer). The music box sound is synthesized in code, with no samples.
- **The 8-bar A-minor waltz** that board 4 plays through its serial jack is ours too. It is in `tools/uart-audio.py`, line 12, and commit `9e8247f` (Dec 2 14:37) calls it an "Original A-minor music-box waltz".
- **The boards' humming voices** are additive synthesis in `tools/choir-synth.mjs`. The concert's hall reverb is noise shaped in code (`tools/violin-worker.py` lines 188-192). We use no samples or loops made by anyone else.
- **Not checked:** we have not compared the two waltzes against a melody database.
- **Files made only from our waltz:**
  - in `web/mystery/play/`: `waltz-steady.mp3`, `boards-hum-together.mp3`, `boards-dreaming.mp3`, `crew-concert-waltz-along.mp3`, `crew-concert-waltz-choir.mp3`, `crew-concert-waltz.json`;
  - in `data/play/`: `crew-concert-waltz/`, `crew-concert-waltz.log`, `concert-waltz/plan.json`.

### 5.2 Pending: the box's tune

**The files made from the music box recording are not in this repository and not on the public site.** The list below is kept as the record of what was made.

The real music box that the boards listen to plays a tune we have not identified yet. We still need its title, its composer, and whether it is in the public domain.

Until then, this section lists every file in the repository that was made from the box. All of them except `data/tunes.json` (and the ignored `data/ears/`) start from one phone recording of the box (`audio.m4a`, 10.54 s decoded), which is not in the repository. `data/tunes.json` comes from the phone mic, live, on Dec 2, 20:12–20:24.

**Tracked in git** (added Dec 3 in commits `0facb07` and `b4bd2b2`, with the crew-concert files re-made in `991abb1`; all in `web/mystery/play/`):

| File | What it holds | Is the box's sound in it? |
|---|---|---|
| `box.wav` | the recording itself, 10.54 s, 32 kHz mono | yes |
| `call-and-answer.wav` | `box.wav`, 0.4 s of silence (12,800 zero samples), then `together.wav`, each part rescaled to a 0.8 peak (measured: same waveforms, cosine 1.000; gains ×8.54 and ×0.89) | yes |
| `eyes.wav`, `heart.wav`, `light.wav`, `lights.wav`, `voice.wav`, `together.wav` | MusicGen-Melody parts generated to follow the recording's melody, 14.94 s each | no, but its melody is re-made |
| `boards-hum-your-box.mp3` | our synthesized music-box tine playing the box's transcribed notes (`data/play/box-choir/melody.json`, `tools/box-choir.mjs`), then the boards humming over it (85.4 s) | no, but its melody and timing are re-played |
| `hum-along-along.mp3` (10.5 s), `hum-along-4min-along.mp3` (4 min), `concert-3min-along.mp3` (3 min), `crew-concert-along.mp3` (3 min) | the box, with the boards' parts over it | yes |
| `hum-along-choir.mp3`, `hum-along-4min-choir.mp3`, `crew-concert-choir.mp3` | the boards alone, holding chords fitted to the box's notes and timing | no, but its chords and timing are used |
| `concert-3min-choir.mp3` | the boards alone; per the /play/ page text, one board sings the box's melody | no, but its melody is used |
| `crew-concert.json` | the chords and note times the Crew concert heard in the box (loop 10.538 s) | no, but its notes are there |
| `index.html`, `index.html.bak-loop`, `concert/index.html` | the pages that play the files above | page text only |

**Not committed yet, but the working-tree `.gitignore` lets them in:**
- `data/play/box-choir/melody.json` and `chords.json`: the box's notes, and chords set on them;
- `data/play/concert-3min/plan.json`, `data/play/hum-along/plan.json`, `data/play/hum-along-4min/plan.json`: the box's notes or chords;
- `data/play/crew-concert/`: `tune.json`, `concert.json`, `parts.json`, `plan.md`, `result.json`, `transcript.jsonl`, plus `data/play/crew-concert.log`. They hold the box's notes and Kiro Crew's parts on them.
- `data/tunes.json`: 4 tunes the ears heard through the phone mic on Dec 2, 20:12–20:24, 24 notes each.
  - Three are in F# major or D# minor, which fits the box (inferred).
  - One is in A minor, which fits our waltz (inferred).

**Kept out of git by `.gitignore`:**
- the WAV files under `data/play/`, including the first MusicGen run in `data/play/run1/`;
- everything under `data/ears/`.

**Text that names `box.wav` as a test input:**
- `.kiro/specs/concert-engine/tasks.md`;
- the prompts of four Kiro runs in `docs/kiro-log/`: `20261203T192914Z-concert-feel-engine/`, `20261203T201620Z-concert-rundown/`, `20261203T223959Z-concert-live-unstuck/` and `20261203T231016Z-concert-free-mode/`.

**Code and logs that use the box recording:**
- `tools/tune-lab.mjs` line 85: the tune lab's "Your music box" choice plays `/play/box.wav`; change it if box.wav leaves;
- `tools/play-along.py` line 20 (writes `box.wav`) and `tools/box-choir.mjs` line 1 (names `audio.m4a`);
- `docs/kiro-log/20261203T201620Z-concert-rundown/output.log`.

**The film:** cut 5's soundtrack is our waltz and the hum (see section 3).

**What happens next:**
- If the tune is in the public domain, we record its title and composer here.
- If it is not, or stays unknown:
  - the files above that hold the box's sound, notes or chords leave the repository, its history and /play/ before the repository is published;
  - the /play/ pages lose those entries, and `tools/tune-lab.mjs` drops its box.wav choice;
  - the box's own sound stays out of the film (no room sound in box shots).

---

## 6. Names and marks

- Intel, Galileo and Quark are trademarks of Intel Corporation.
- Kiro is a product of Amazon Web Services.
- Other product names belong to their owners. That includes the shops and adapter brands named in the wiring notes, for example in `docs/diagrams/g4-voice-chain.png`.

We use these names only to say what the hardware and tools are. The Intel and Galileo marks visible on the boards and in the Commons photo are the boards' own silkscreen.

---

## Appendix A: VL53L0X notice (Pololu and STMicroelectronics)

This notice applies to `kit/board/vl53l0x.js`. It is copied verbatim from `LICENSE.txt` in github.com/pololu/vl53l0x-arduino.

```
Copyright (c) 2017-2022 Pololu Corporation.  For more information, see

https://www.pololu.com/
https://forum.pololu.com/

Permission is hereby granted, free of charge, to any person
obtaining a copy of this software and associated documentation
files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use,
copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following
conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES
OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
OTHER DEALINGS IN THE SOFTWARE.

=================================================================

Most of the functionality of this library is based on the VL53L0X
API provided by ST (STSW-IMG005), and some of the explanatory
comments are quoted or paraphrased from the API source code, API
user manual (UM2039), and the VL53L0X datasheet.

The following applies to source code reproduced or derived from
the API:

-----------------------------------------------------------------

Copyright © 2016, STMicroelectronics International N.V.  All
rights reserved.

Redistribution and use in source and binary forms, with or
without modification, are permitted provided that the following
conditions are met:
* Redistributions of source code must retain the above copyright
notice, this list of conditions and the following disclaimer.
* Redistributions in binary form must reproduce the above
copyright notice, this list of conditions and the following
disclaimer in the documentation and/or other materials provided
with the distribution.
* Neither the name of STMicroelectronics nor the
names of its contributors may be used to endorse or promote
products derived from this software without specific prior
written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND
CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES,
INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, AND
NON-INFRINGEMENT OF INTELLECTUAL PROPERTY RIGHTS ARE DISCLAIMED.
IN NO EVENT SHALL STMICROELECTRONICS INTERNATIONAL N.V. BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT
OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS;
OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE
USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH
DAMAGE.

-----------------------------------------------------------------
```

## Appendix B: three.js

This license applies to `docs/build/vendor/` and `web/mystery/build/vendor/`. It is copied verbatim from the `LICENSE` file in three@0.160.0.

```
The MIT License

Copyright © 2010-2023 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## Appendix C: SIL Open Font License 1.1 (IBM Plex Mono, VT323)

This license applies to the `plex400.woff2`, `plex600.woff2` and `vt323.woff2` files in `web/mystery/fonts/`, `web/predict/fonts/` and `web/solo/fonts/`. The copyright lines and the license text are copied verbatim from the `OFL.txt` files in github.com/google/fonts (`ofl/ibmplexmono`, `ofl/vt323`).

```
Copyright © 2017 IBM Corp. with Reserved Font Name "Plex"

Copyright 2011, The VT323 Project Authors (peter.hull@oikoi.com)

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```

## Sources

- **Kiroween rules:** kiroween.devpost.com/rules (Submission Period; "New Projects Only"; third-party material).
- **VL53L0X:**
  - github.com/pololu/vl53l0x-arduino (`LICENSE.txt`);
  - our port's header, `kit/board/vl53l0x.js` line 2.
- **Fonts:** github.com/google/fonts, the `METADATA.pb` and `OFL.txt` files in the ofl/ folders below, and `METADATA.pb` and `LICENSE.txt` in `apache/specialelite`:
  - `ofl/ibmplexmono`, `ofl/vt323`;
  - `ofl/imfellenglish`, `ofl/imfellenglishsc`.
- **Photo:** commons.wikimedia.org/wiki/File:Embedded_World_2014_Intel_Galileo.jpg
- **Piper and its voices:**
  - huggingface.co/rhasspy/piper-voices: `en/en_US/libritts_r/medium/MODEL_CARD` and `en/en_US/lessac/medium/MODEL_CARD`;
  - github.com/OHF-Voice/piper1-gpl: `docs/LICENSING.md` and `docs/COMMERCIAL_USE.md`;
  - the Lessac corpus license: cstr.ed.ac.uk/projects/blizzard/2013/lessac_blizzard2013/license.html;
  - LibriTTS-R: openslr.org/141.
- **MusicGen-Melody:** huggingface.co/facebook/musicgen-melody
- **Whisper:**
  - huggingface.co/Systran/faster-whisper-small.en;
  - github.com/openai/whisper (README);
  - huggingface.co/openai/whisper-small.en.
- **DDSP:**
  - github.com/magenta/ddsp (`LICENSE`);
  - the timbre-transfer Colab, `ddsp/colab/demos/timbre_transfer.ipynb`.
- **mini-swe-agent:** github.com/SWE-agent/mini-swe-agent (`LICENSE.md`).
- **mraa:** github.com/eclipse/mraa
- **Intel firmware:**
  - web.archive.org/web/20190716173916/https://downloadcenter.intel.com/download/26417/Intel-Galileo-Firmware-Updater-and-Drivers (license prompt and MD5 list);
  - the zip URL in `kit/scripts/get-capsule.sh`.
- **OpenAI text to speech:** platform.openai.com/docs/guides/text-to-speech
