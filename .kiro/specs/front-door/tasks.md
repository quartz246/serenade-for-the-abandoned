# Front door: tasks

Tasks 1 to 9 were written as T1 to T9 until Dec 3, 23:45; the numbers are the same. The form `N.` is the one the `/kiro/` page lists.

- [x] 1. Write `web/mystery/front.json` (R4)
- [x] 2. Archive the DAEMON page with git mv and check its paths (R6)
- [x] 3. Write the new `web/mystery/index.html` (R1, R2, R3, R4, R7)
- [x] 4. Write `web/mystery/nav.js` (R5)
- [x] 5. Add the nav.js script line to kit, build, play, kiro and live, and not to serenade (R5a)
- [x] 6. Write `server/try.js` and update `package.json` (R8)
- [x] 7. Write `test/front.test.js` (R9)
- [x] 8. Run `npm test` (R9)
- [x] 9. Film card shows only "The film arrives Dec 4" (no image, no link) while `film` is empty; add `poster` to `front.json`; test it (R4, R9)
- [x] 10. **The row of boards and the service.** `web/mystery/front.js` (new: `FrontLive` with `goodState`, `goodRow`, `truthOf`, `jobWords`, `tiles`, and `mount(env)` filling `#boards` and `#wiz`), the `#service` section, the line of two in-page links and the `front.js` script line in `web/mystery/index.html`, and R2's new words. Tests in `test/front.test.js`: the truth and job rules with `node:vm`; a fake document and fake `fetch` show seven tiles, "not known" when nothing answers, and the two closed-wizard sentences. (R10, R11, R14, R15)
- [x] 11. **The boards' work.** `ageWords`, `journal`, `spring`, `awake`, `jobLines` in `web/mystery/front.js`, and the `#work` section (spring, who is awake, the journal, the jobs) in `web/mystery/index.html`. Tests: each function with `node:vm`; with the fakes, a hub that stops answering empties the section and says so. (R12, R14, R15)
- [x] 12. **The camera.** `sameBytes`, `camWords` and the camera part of `mount` in `web/mystery/front.js`, the button and its messages in `web/mystery/index.html`. Tests with the fakes: no camera request before the press; the only camera route is `/ears/api/job/frame`; 403 gives "The camera is not open to visitors." and stops; the same bytes for 5 s give "No new picture for N s."; it stops after 120 s. (R13, R14, R15)
- [x] 13. **Browser check.** The page was looked at in a browser at 1280 px and at 390 px; fix what was found (design.md, "After the browser check"): each journal entry says its kind (`kindWords`), with the legend; the journal shows all the hub gives, oldest first; the camera block sits between the jobs and the journal; the film card goes back to words when its poster cannot load; the gauge has an edge; no icon request. Tests in `test/front.test.js` for each. (R7, R12, R13, R16)
- [x] 14. **The legend says what "sim" is.** In `web/mystery/index.html` the row's legend takes R11's new words ("sim: a simulated board on this computer, running the real board program."); the gauge's edge takes the dim colour so an empty gauge shows; an empty camera message takes no room. Tests in `test/front.test.js`. (R11, R12)
- [x] 15. **Who starts a job, and what the concert job is.** The two paragraphs under "Give a board a job" in `web/mystery/index.html` take R10's new words: the workshop starts the job; boards G1 to G6 can be given the concert job. Test in `test/front.test.js`. (R10)
- [x] 16. **How it is built.** The `#built` section in `web/mystery/index.html` between the service and the boards' work: three pictures with captions (two as scaled copies under `web/mystery/build/img/small/`), what each board has, what is wired, how it connects to Kiro, and the link to `/build/`. Tests in `test/front.test.js`; the film test's "no `<img`" check becomes "the film card holds no picture and every `<img` loads from `/build/img/`". (R17, R7)

