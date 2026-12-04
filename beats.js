// Finds the beats and the drops of a track, in the browser, when it is put on a deck.
//   1. Keep only the bass (below 160 Hz) and measure 200 times a second how strong it is.
//   2. The estimated tempo is only a whole number. Try tempos close to it and take the one at which the bass hits
//      fall onto the same moment of every beat. That moment is where the beat starts.
//   3. A drop is a beat after which the bass is much stronger than before it.
//   4. The music begins at the first beat after the silence at the beginning (if there is any).
// Assumes one constant tempo, as is usual for music made with a computer.

const FRAMES = 200;      // measurements per second
const PHASES = 48;       // a beat is divided into this many moments
const TEMPO_SEARCH = 0.012;  // try tempos up to 1.2 % away from the estimate
const DROP_BEATS = 16;   // compare this many beats before and after
const UNSURE = 1.3;      // below this, the beat is not clear
const DROP_RISE = 0.25;  // the bass has to rise by this share of its usual maximum
const SOUND = 0.03;      // music = louder than this share of its loud parts (30 dB below them)

async function findBeats(buffer, estimate) {
  // 1. The bass
  const rate = 8000;
  const offline = new OfflineAudioContext(1, Math.ceil(buffer.duration * rate), rate);
  const source = new AudioBufferSourceNode(offline, { buffer });
  const filter = new BiquadFilterNode(offline, { type: 'lowpass', frequency: 160 });
  source.connect(filter).connect(offline.destination);
  source.start();
  const bass = (await offline.startRendering()).getChannelData(0);
  const hop = rate / FRAMES;
  const level = new Float32Array(Math.floor(bass.length / hop));
  for (let i = 0; i < level.length; i++) {
    let sum = 0;
    for (let j = 0; j < hop; j++) sum += bass[i * hop + j] ** 2;
    level[i] = Math.sqrt(sum / hop);
  }
  const hits = level.map((value, i) => Math.max(0, value - (level[i - 2] || 0)));

  // 2. Exact tempo and start of the beat
  let pause = performance.now();
  let best = { score: 0, bpm: estimate, phase: 0 };
  for (let bpm = estimate * (1 - TEMPO_SEARCH); bpm <= estimate * (1 + TEMPO_SEARCH); bpm += 0.02) {
    if (performance.now() - pause > 6) {  // let the picture move on in between
      await new Promise((go) => setTimeout(go));
      pause = performance.now();
    }
    const period = (60 / bpm) * FRAMES;
    const sums = new Float32Array(PHASES);
    for (let i = 0; i < hits.length; i++) sums[Math.floor(((i / period) % 1) * PHASES)] += hits[i];
    const average = sums.reduce((a, b) => a + b, 0) / PHASES;
    for (let p = 0; p < PHASES; p++) {
      const before = sums[(p + PHASES - 1) % PHASES];
      const after = sums[(p + 1) % PHASES];
      const score = (before + 2 * sums[p] + after) / 4 / average;
      if (score > best.score) best = { score, bpm, phase: (p + 0.5 + (after - before) / (before + sums[p] + after)) / PHASES };
    }
  }
  const beat = 60 / best.bpm;
  const first = (best.phase - Math.floor(best.phase)) * beat;  // seconds

  // 3. The bass of every beat, and the drops
  const count = Math.floor((buffer.duration - first) / beat);
  const strength = [];
  for (let k = 0; k < count; k++) {
    const from = Math.round((first + k * beat) * FRAMES);
    const part = level.subarray(from, from + Math.round(beat * FRAMES));
    strength.push(part.reduce((a, b) => a + b, 0) / Math.max(1, part.length));
  }
  const usual = [...strength].sort((a, b) => a - b)[Math.floor(count * 0.95)] || 1;
  const mean = (from, to) => strength.slice(from, to).reduce((a, b) => a + b, 0) / (to - from) / usual;
  const rise = strength.map((_, k) => (k < DROP_BEATS || k > count - DROP_BEATS ? 0 : mean(k, k + DROP_BEATS) - mean(Math.max(0, k - DROP_BEATS), k)));
  const peaks = rise.map((value, k) => ({ value, k })).filter(({ value, k }) =>
    value > 0.02 && value === Math.max(...rise.slice(Math.max(0, k - DROP_BEATS), k + DROP_BEATS + 1)));
  peaks.sort((a, b) => b.value - a.value);
  const bar = peaks.length > 0 ? peaks[0].k % 4 : 0;  // the strongest drop is taken as the first beat of a bar
  const clear = peaks.filter((peak) => peak.value > DROP_RISE);
  const drops = (clear.length > 0 ? clear : peaks.slice(0, 1))
    .map(({ k }) => Math.round((k - bar) / 4) * 4 + bar).sort((a, b) => a - b);

  // 4. Where the music begins: the beat closest to the first moment that is not silent. All sounds count here, not only
  // the bass, because many tracks begin without it.
  const samples = buffer.getChannelData(0);
  const step = Math.floor(buffer.sampleRate / FRAMES);
  const loudness = [];
  for (let from = 0; from + step <= samples.length; from += step) {
    let sum = 0;
    for (let j = from; j < from + step; j += 4) sum += samples[j] ** 2;  // every 4th sample is enough
    loudness.push(Math.sqrt((sum * 4) / step));
  }
  const loud = [...loudness].sort((a, b) => a - b)[Math.floor(loudness.length * 0.95)] || 1;
  const sound = Math.max(0, loudness.findIndex((value) => value > loud * SOUND)) / FRAMES;  // seconds
  const begin = first + Math.max(0, Math.round((sound - first) / beat)) * beat;

  return {
    bpm: best.bpm,
    begin,                                           // the first beat of the music, in seconds
    start: first + bar * beat,                       // the first beat of the first bar, in seconds
    sure: best.score,                                // 1 = no beat found; the higher, the clearer
    drops: [...new Set(drops)].map((k) => first + k * beat),  // seconds
    level: Array.from(level),                        // for the picture on the screen of a deck
    top: Math.max(...level.filter((_, i) => i % 5 === 0)) || 1,
  };
}
