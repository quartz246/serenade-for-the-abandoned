// Voices for the minds: OpenAI text-to-speech (gpt-4o-mini-tts), one voice + acting direction per mind.
// Only lines the server itself produced can be spoken (each gets a one-time id), so the endpoint is not a free TTS.
// Key: OPENAI_API_KEY from the environment (systemd EnvironmentFile). Never logged.
import { createHash } from 'node:crypto';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CACHE = join(fileURLToPath(new URL('..', import.meta.url)), 'data/tts_cache');
mkdirSync(CACHE, { recursive: true });
const MODEL = process.env.TTS_MODEL || 'gpt-4o-mini-tts';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PIPER = join(ROOT, 'tts/.venv/bin/python'), PIPER_MODEL = join(ROOT, 'tts/en_US-libritts_r-medium.onnx');
const HAS_PIPER = existsSync(PIPER) && existsSync(PIPER_MODEL);
const ON = (!!process.env.OPENAI_API_KEY || HAS_PIPER) && process.env.TTS !== 'off';
let openaiOk = !!process.env.OPENAI_API_KEY;   // flips off after an auth failure; Piper takes over
// Piper fallback: a different LibriTTS speaker per mind, and a speed per mind (length_scale > 1 = slower)
const PIPER_VOICE = { it: [10, 1.35], 1: [92, 1.0], 2: [3, 0.92], 3: [27, 0.95], 4: [118, 1.25], 5: [216, 1.0], 6: [60, 1.15], 7: [163, 1.2], heart: [3, 1.15], lamp: [92, 1.0], narrator: [44, 1.1], 'organ:lights': [92, 1.0], 'organ:heart': [3, 1.15], 'organ:light': [27, 0.95], 'organ:voice': [118, 1.1], 'organ:eyes': [216, 1.0], 'organ:ears': [60, 1.1], 'organ:memory': [163, 1.2] };
function piper(text, who) {
  const [spk, len] = PIPER_VOICE[who] || PIPER_VOICE.narrator;
  return new Promise((resolve) => {
    const out = join(CACHE, 'tmp-' + Math.random().toString(36).slice(2) + '.wav');
    const p = spawn(PIPER, ['-m', 'piper', '-m', PIPER_MODEL, '--speaker', String(spk), '--length-scale', String(len), '-f', out], { stdio: ['pipe', 'ignore', 'ignore'] });
    p.on('close', () => { try { const b = readFileSync(out); resolve(b); } catch { resolve(null); } });
    p.stdin.end(text);
  });
}

const BASE = 'You are a human mind trapped inside a small old computer in a dark, abandoned research station. Something is hunting you. Speak quietly, close to the microphone, with real fear under the words. Never sound like an assistant.';
export const VOICES = {
  1: { voice: 'coral', how: 'Ruby, the station chief: clipped, proud, controlling her fear with hard short sentences.' },
  2: { voice: 'shimmer', how: 'Amber, the youngest: fast, breathless, trembling, apologising, close to tears.' },
  3: { voice: 'verse', how: 'Sunny, a cheerful statistician: forced nervous laughter, jokes cracking under terror.' },
  4: { voice: 'ash', how: 'Moss: very slow, soft, almost whispering, notices tiny details, long pauses.' },
  5: { voice: 'echo', how: 'Mint, a sarcastic engineer: dry, bitter, suspicious of everyone, low voice.' },
  6: { voice: 'fable', how: 'Sky, a dreamy theorist: distant, hypnotic, as if listening to music only they can hear.' },
  7: { voice: 'onyx', how: 'Plum, the old professor: slow, formal, a little confused, an old man\'s voice, occasional Latin.' },
  it: { voice: 'ballad', how: 'IT: not human. Something ancient speaking through a dead researcher. Very slow, intimate, amused, almost tender, each word placed like a stone. No fear at all.', base: false },
  heart: { voice: 'fable', how: 'An old wind-up music box that has just been woken after years in the dark, speaking through seven tiny computers. Soft, slow, fragile like porcelain, tender and a little amazed to be alive. Sad but hopeful. Close to the microphone, no fear, no drama.', base: false },
  lamp: { voice: 'coral', how: 'A friendly bedside lamp talking to the person it looks after: warm, calm, clear, kind, like a caring grandchild. Short and plain, never dramatic.', base: false },
  // Serenade: each board has its own voice (the old Galileos talking to each other and to the person)
  'organ:lights': { voice: 'coral', how: 'Board one, the LIGHTS: the host of the little group of old computers. Warm, clear, curious, a little proud, speaks to the person directly. Short sentences.', base: false },
  'organ:heart': { voice: 'ballad', how: 'Board two, the HEART: feels the wind key. Slow, low, gentle, a little sleepy, like an old clock.', base: false },
  'organ:light': { voice: 'nova', how: 'Board three, the LIGHT: watches light and flame. Bright, quick, precise, excited by small changes.', base: false },
  'organ:voice': { voice: 'shimmer', how: 'Board four, the VOICE: the singer. Airy, musical, almost singing the words.', base: false },
  'organ:eyes': { voice: 'echo', how: 'Board five, the EYES: careful, dry, factual, a little shy about what it cannot see.', base: false },
  'organ:ears': { voice: 'sage', how: 'Board six, the EARS: listens to everything. Calm, attentive, soft, a musician describing what it hears.', base: false },
  'organ:memory': { voice: 'onyx', how: 'Board seven, the MEMORY: old, slow, deep, remembers songs from long ago.', base: false },
  narrator: { voice: 'sage', how: 'A narrator reading a found document about a haunted station: low, calm, ominous, unhurried.' },
};

const pending = new Map(); // id -> { who, text, dying }
export function register(who, text, { dying = false } = {}) {
  if (!ON || !text) return null;
  const id = createHash('sha256').update(`${who}|${dying}|${text}`).digest('hex').slice(0, 24);
  pending.set(id, { who, text, dying });
  if (pending.size > 2000) pending.delete(pending.keys().next().value);
  return id;
}

export async function audioFor(id) {
  for (const ext of ['.mp3', '.wav']) { const f = join(CACHE, id + ext); if (existsSync(f)) return readFileSync(f); }
  const f = join(CACHE, id + '.mp3');
  const job = pending.get(id);
  if (!job || !ON) return null;
  if (!openaiOk) { const w = await piper(job.text.slice(0, 600), job.who); if (w) writeFileSync(join(CACHE, id + '.wav'), w); return w; }
  const v = VOICES[job.who] || VOICES.narrator;
  const instructions = `${v.base === false ? '' : BASE + ' '}${v.how}${job.dying ? ' You are dying as you say this: your voice breaks apart, fading, the last breath of a mind being erased.' : ''}`;
  const r = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, voice: v.voice, input: job.text.slice(0, 600), instructions, response_format: 'mp3' }),
  });
  if (!r.ok) {
    console.error('tts error', r.status);
    if (r.status === 401 || r.status === 403) { openaiOk = false; console.error('openai voice key rejected; using Piper'); }
    if (!HAS_PIPER) return null;
    const w = await piper(job.text.slice(0, 600), job.who); if (w) writeFileSync(join(CACHE, id + '.wav'), w); return w;
  }
  const buf = Buffer.from(await r.arrayBuffer());
  writeFileSync(f, buf);
  return buf;
}
export const ttsOn = () => ON;
