// Offline copy: seven simulated boards, no AI, no voice, nothing reachable. Works on Windows (no shell env syntax).
// Usage: npm start   (open http://localhost:8190/)
const DEAD = 'http://127.0.0.1:9';
process.env.KIT_SIM = '1';
process.env.SERENADE_AI = 'off';
process.env.MYSTERY_AI = 'test';
process.env.TTS = 'off';
process.env.PORT = process.env.PORT || '8190';
process.env.STRIP_MAPPER = DEAD;
process.env.BRAIN_CTL = DEAD;
process.env.TUNE_LAB = DEAD;
await import('./mystery-server.js');
