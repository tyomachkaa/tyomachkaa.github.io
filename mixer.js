// Two decks (here called lines: 0 = A, 1 = B) and what a DJ does with them: matching the tempo, starting on the beat,
// scrolling, jumping to a drop. The crossfader only moves by the user's hand.
// A track is loaded from Jamendo as a whole when it is put on a deck, kept in memory, and forgotten when it is taken off.
// Pitch moves with the tempo, as on a record player.

const MATCH = 0.16;      // tempo is matched if the track has to be changed by at most 16 %
const RETURN = 1;        // when only one track plays, the tempo goes back to its own by this many BPM per second
const LEAD = 0.05;       // seconds needed to prepare a start
const BASS_CUT = -20;    // decibel: for the bass of one line, so that two basses do not clash
const FILTER = { low: 200, high: 3000, resonance: 4 };  // Hz at the ends of the filter knob; resonance in decibel
const ECHO = { beats: 0.75, again: 0.5, send: 0.7 };   // echo every 3/4 beat; each repeat half as loud as the one before

const Mixer = {
  context: null,
  fader: 0.5,     // 0 = only line A, 1 = only line B
  tempo: null,    // BPM of the mix
  lines: [0, 1].map(() => ({ state: 'empty', track: null, filtered: 0, echo: false })),  // filtered: -1 to 1, see setFilter()
  onChange() {},  // live.js puts its own function here

  wake() {
    if (!this.context) {
      this.context = new AudioContext();
      this.master = new GainNode(this.context, { gain: 0.8 });
      const limiter = new DynamicsCompressorNode(this.context, { threshold: -6, ratio: 12, attack: 0.003, release: 0.1 });
      this.master.connect(limiter).connect(this.context.destination);
      // The way of the sound of a line: bass (made weaker when both play) > filter > crossfader > out. After the
      // crossfader it also goes to the echo, which repeats it more and more quietly.
      this.lines.forEach((line, index) => {
        line.bass = new BiquadFilterNode(this.context, { type: 'lowshelf', frequency: 180 });
        line.filter = new BiquadFilterNode(this.context, { type: 'lowpass', frequency: this.context.sampleRate / 2, Q: FILTER.resonance });
        line.gain = new GainNode(this.context, { gain: 0 });
        line.echoSend = new GainNode(this.context, { gain: 0 });
        line.delay = new DelayNode(this.context, { maxDelayTime: 2 });
        line.echoBack = new GainNode(this.context, { gain: ECHO.again });
        line.bass.connect(line.filter).connect(line.gain).connect(this.master);
        line.gain.connect(line.echoSend).connect(line.delay).connect(this.master);
        line.delay.connect(line.echoBack).connect(line.delay);
        this.setFilter(index, line.filtered);
      });
      this.last = this.context.currentTime;
      setInterval(() => this.update(), 25);
    }
    if (this.context.state === 'suspended') this.context.resume();
  },

  // Put a track on a line: load it and look for its beats. Nothing plays yet.
  async load(index, track) {
    this.wake();
    this.clear(index);
    const line = this.lines[index];
    line.track = track;
    line.state = 'loading';
    this.onChange();
    try {
      // A second try, because Jamendo sometimes drops a connection
      const response = await fetch(track.audio).catch(() => fetch(track.audio));
      if (!response.ok) throw new Error(`Jamendo answers ${response.status}`);
      const buffer = await this.context.decodeAudioData(await response.arrayBuffer());
      const beats = await findBeats(buffer, track.bpm);
      if (line.track !== track || line.state !== 'loading') return;  // something else was put here in the meantime
      line.buffer = buffer;
      line.beats = beats;
      line.cue = beats.begin;  // at the first beat of the music
      line.state = 'ready';
    } catch (error) {
      if (line.track === track) line.state = 'failed';
    }
    this.onChange();
  },

  clear(index) {
    const line = this.lines[index];
    this.stop(index);
    Object.assign(line, { track: null, state: 'empty', buffer: null, beats: null, resume: false });
    this.onChange();
  },

  other(index) { return this.lines[1 - index]; },
  shareOf(index) { return index === 0 ? 1 - this.fader : this.fader; },  // how much of a line is heard, 0 to 1
  isPlaying(line) { return line.state === 'playing'; },

  // How a line runs at a time: while a jump is planned but not there yet, as before the jump
  runAt(line, time) { return line.before && time < line.run.time ? line.before : line.run; },

  // Where a line is in its track, in seconds
  position(line, time = this.context.currentTime) {
    const run = this.runAt(line, time);
    return run.position + (time - run.time) * run.rate;
  },

  // The speed at which a line has to play for the tempo of the mix; 1 if it is too far away
  rateFor(line, tempo = this.tempo) {
    const rate = tempo / line.beats.bpm;
    return Math.abs(rate - 1) <= MATCH ? rate : 1;
  },
  matches(line) { return this.tempo === null || Math.abs(this.tempo / line.beats.bpm - 1) <= MATCH; },

  // The number of the beat at a place (seconds) in the track, and back. Beat 0 is the first one of a bar.
  beatAt(line, position) { return ((position - line.beats.start) * line.beats.bpm) / 60; },
  placeOf(line, beat) { return line.beats.start + (beat * 60) / line.beats.bpm; },

  // The next beat of a playing line: its time and its number. With `like`: the next one that has the same place in
  // its bar as the beat `like` (first to first, third to third).
  nextBeat(line, like) {
    const soon = this.context.currentTime + LEAD;
    const now = this.beatAt(line, this.position(line, soon));
    let beat = Math.ceil(now);
    if (like !== undefined) beat += (((like - beat) % 4) + 4) % 4;
    return { time: soon + ((beat - now) * 60) / (line.beats.bpm * this.runAt(line, soon).rate), beat };
  },

  // Let a line play from `position` (seconds in the track) at the time `time`
  begin(line, time, position) {
    const rate = this.rateFor(line);
    if (line.source) line.source.stop(time);
    line.leaving = line.source;  // plays on until `time`
    const source = new AudioBufferSourceNode(this.context, { buffer: line.buffer, playbackRate: rate });
    source.connect(line.bass);
    source.start(time, position);
    source.onended = () => { if (line.source === source) this.stop(this.lines.indexOf(line)); };
    line.before = this.isPlaying(line) ? this.runAt(line, this.context.currentTime) : null;
    line.run = { time, position, rate };
    line.source = source;
    line.state = 'playing';
  },

  // End the sound of a line
  silence(line) {
    if (line.source) {
      const source = line.source;
      line.source = null;
      source.stop();
      if (line.leaving) line.leaving.stop();
      line.leaving = null;
    }
    if (this.isPlaying(line)) line.state = 'ready';
  },

  stop(index) {
    this.silence(this.lines[index]);
    if (!this.lines.some((line) => this.isPlaying(line))) this.tempo = null;
    this.onChange();
  },

  canStart(index) { return ['ready', 'playing'].includes(this.lines[index].state); },

  // Let a line play from `position`. If something plays already: on its next beat, or (not `atOnce`) on the next one
  // with the same place in the bar, so that the bars of both tracks fit.
  start(index, position, atOnce) {
    const line = this.lines[index];
    const clock = [this.other(index), line].find((one) => this.isPlaying(one));
    let time = this.context.currentTime + LEAD;
    if (clock) time = this.nextBeat(clock, atOnce ? undefined : Math.round(this.beatAt(line, position))).time;
    else this.tempo = line.beats.bpm;
    this.lastStarted = line;
    this.begin(line, time, position);
    this.onChange();
  },

  // Button "Play" / "Pause". A paused line stays where it is.
  toggle(index) {
    if (!this.canStart(index)) return;
    const line = this.lines[index];
    if (this.isPlaying(line)) {
      line.cue = this.onBeat(line, this.position(line));
      this.stop(index);
    } else {
      this.start(index, line.cue);
    }
  },

  // Button "Drop": play from the next drop of this line, at once. The other line and the crossfader stay as they are.
  drop(index) {
    if (!this.canStart(index)) return;
    const line = this.lines[index];
    const drops = line.beats.drops;
    const now = this.isPlaying(line) ? this.position(line) + LEAD : line.cue - LEAD;
    this.start(index, drops.find((drop) => drop > now) ?? drops[0] ?? line.beats.start, true);
  },

  // The beat that is closest to a place in the track (seconds). Beat 0 is the first one of the first whole bar, so the
  // beats before it have numbers below 0.
  onBeat(line, position) {
    const first = Math.ceil(this.beatAt(line, 0));
    const last = Math.floor(this.beatAt(line, line.buffer.duration)) - 1;
    return Math.max(0, this.placeOf(line, Math.max(first, Math.min(last, Math.round(this.beatAt(line, position))))));
  },

  // Scrolling, in three steps. 1: the user takes hold of a line. It is silent while it is moved.
  hold(index) {
    const line = this.lines[index];
    line.resume = this.isPlaying(line);
    if (!line.resume) return;
    line.cue = this.position(line);
    this.silence(line);
  },

  // 2: the user moves it to another place (seconds)
  scroll(index, position) {
    const line = this.lines[index];
    line.cue = Math.max(0, Math.min(line.buffer.duration, position));
  },

  // 3: the user lets go. The line rests on the closest beat. If it played before, it plays on.
  letGo(index) {
    const line = this.lines[index];
    if (!this.canStart(index)) return;  // taken away in the meantime
    line.cue = this.onBeat(line, line.cue);
    if (line.resume && !this.isPlaying(line)) {
      if (this.isPlaying(this.other(index))) {
        // Go up to two beats back or one forward, so that the bars fit and there is no wait
        const beat = Math.round(this.beatAt(line, line.cue));
        const apart = (((this.nextBeat(this.other(index)).beat - beat) % 4) + 4) % 4;
        line.cue = this.onBeat(line, this.placeOf(line, beat + (apart > 1 ? apart - 4 : apart)));
      }
      this.start(index, line.cue);
    }
    line.resume = false;
    this.onChange();
  },

  setFader(value) { this.fader = Math.max(0, Math.min(1, value)); },

  // The filter knob of a line: below 0 the highs go (low pass, at -1 only below 200 Hz is left), above 0 the lows go
  // (high pass, at 1 only above 3000 Hz is left), 0 = off
  setFilter(index, value) {
    const line = this.lines[index];
    line.filtered = value;
    if (!this.context) return;
    const now = this.context.currentTime;
    const top = this.context.sampleRate / 2;
    const type = value > 0 ? 'highpass' : 'lowpass';
    const frequency = value > 0 ? 20 * (FILTER.high / 20) ** value : top * (FILTER.low / top) ** -value;
    if (line.filter.type === type) {
      line.filter.frequency.setTargetAtTime(frequency, now, 0.01);
    } else {  // passing the middle: change at once, so that the other kind does not begin at the old frequency
      line.filter.type = type;
      line.filter.frequency.cancelScheduledValues(now);
      line.filter.frequency.setValueAtTime(frequency, now);
    }
  },

  // Echo of a line on or off. Turned off, the repeats that are already there fade out on their own: the "echo out" of DJs.
  toggleEcho(index) {
    this.wake();
    const line = this.lines[index];
    line.echo = !line.echo;
    line.echoSend.gain.setTargetAtTime(line.echo ? ECHO.send : 0, this.context.currentTime, 0.01);
    this.onChange();
  },

  // 40 times a second
  update() {
    const now = this.context.currentTime;
    const passed = now - this.last;
    this.last = now;

    // Two basses at once sound muddy: only the louder line keeps its bass; with the fader in the middle, the one started last
    const both = this.lines.every((line) => this.isPlaying(line));
    const strong = Math.abs(this.fader - 0.5) > 0.05 ? this.lines[Math.round(this.fader)] : this.lastStarted;
    this.lines.forEach((line, index) => {
      const bpm = this.tempo || (line.beats ? line.beats.bpm : 120);  // the echo repeats in the tempo of the mix
      line.delay.delayTime.setTargetAtTime((60 / bpm) * ECHO.beats, now, 0.1);
      const share = this.shareOf(index);
      line.gain.gain.setTargetAtTime(Math.sin((share * Math.PI) / 2), now, 0.015);
      line.bass.gain.setTargetAtTime(both && line !== strong ? BASS_CUT : 0, now, 0.03);
    });

    // Only one line plays: let the tempo go back to the track's own
    const playing = this.lines.filter((line) => this.isPlaying(line));
    if (playing.length === 1 && now > playing[0].run.time) {
      const line = playing[0];
      const own = line.beats.bpm;
      if (Math.abs(this.tempo - own) > MATCH * own) this.tempo = own;  // it was never matched
      if (this.tempo !== own) {
        this.tempo += Math.max(-RETURN * passed, Math.min(RETURN * passed, own - this.tempo));
        const position = this.position(line, now);
        line.run = { time: now, position, rate: this.rateFor(line) };
        line.before = null;
        line.source.playbackRate.value = line.run.rate;
      }
    }
  },
};
