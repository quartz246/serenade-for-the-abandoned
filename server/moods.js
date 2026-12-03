// What a board's mind looks like on its own lamp (its LEDs on board 1's strip). Always in the board's OWN color,
// shaded by what is going on inside it: thinking, speaking, or the mood its agent says it is in.
// pattern = on/off steps the strip walks through (one step every ~0.25 s); level = brightness 0..1; flicker = unsteady.

export const MOODS = {
  happy:   { tint: '#ffd23f', mix: 0.35, level: 1,    pattern: [1, 1, 1, 0, 1, 1, 1, 0] },   // warm, bright, bouncing
  proud:   { tint: '#ffffff', mix: 0.3,  level: 1,    pattern: [1] },                         // bright and steady
  calm:    { tint: null,      mix: 0,    level: 0.6,  pattern: [1] },                         // its own color, soft and steady
  curious: { tint: '#7fe0ff', mix: 0.25, level: 0.9,  pattern: [1, 0, 0, 1, 0, 0, 0, 0] },   // little glances
  sad:     { tint: '#2040a0', mix: 0.5,  level: 0.3,  pattern: [1] },                         // dim, sinking into blue
  lonely:  { tint: '#2040a0', mix: 0.4,  level: 0.25, pattern: [1, 1, 1, 1, 1, 1, 0, 0] },
  worried: { tint: '#ff6a00', mix: 0.35, level: 0.8,  pattern: [1, 0, 1, 0], flicker: true },  // unsteady
  scared:  { tint: '#ff2a00', mix: 0.4,  level: 0.9,  pattern: [1, 0], flicker: true },
  sleepy:  { tint: null,      mix: 0,    level: 0.15, pattern: [1, 1, 1, 1, 0, 0, 0, 0] },
  dreamy:  { tint: '#8a5cff', mix: 0.45, level: 0.45, pattern: [1, 1, 0, 0, 0, 0, 0, 0] },   // drifting violet
  excited: { tint: '#ff4fb0', mix: 0.3,  level: 1,    pattern: [1, 0, 1, 0, 1, 1, 0, 0] },
};
export const MOOD_WORDS = Object.keys(MOODS);
export const THINKING = { level: 1, pattern: [1, 0, 1, 0, 0, 0] };                 // quick double blink: working it out
export const SPEAKING = { level: 1, pattern: [1, 1, 0, 1, 1, 1, 0, 1] };           // like syllables
export const MOOD_ASK = `Begin your final answer with your mood in square brackets, one of: ${MOOD_WORDS.map((m) => `[${m}]`).join(' ')}.`;

const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export const mix = (a, b, t) => { if (!b || !t) return a; const x = rgb(a), y = rgb(b); return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join(''); };

// "[happy] I feel..." -> {mood:'happy', text:'I feel...'}; unknown or missing -> mood null
export function parseMood(s) {
  const m = String(s || '').match(/^\s*\[([a-z]+)\]\s*/i);
  const mood = m && MOODS[m[1].toLowerCase()] ? m[1].toLowerCase() : null;
  return { mood, text: m ? String(s).slice(m[0].length).trim() : String(s || '').trim() };
}

// mind: {thinking, speakingUntil, mood, moodUntil}; returns segment fields to lay over the board's normal lamp, or null
export function design(color, mind, now = Date.now()) {
  if (!mind) return null;
  if (now < (mind.speakingUntil || 0)) { const m = mind.mood && now < mind.moodUntil ? MOODS[mind.mood] : null; return { on: true, color: m ? mix(color, m.tint, m.mix) : color, ...SPEAKING }; }
  if (mind.thinking) return { on: true, color, ...THINKING };
  if (mind.mood && now < (mind.moodUntil || 0)) { const m = MOODS[mind.mood]; return { on: true, color: mix(color, m.tint, m.mix), level: m.level, pattern: m.pattern, flicker: !!m.flicker }; }
  return null;
}
