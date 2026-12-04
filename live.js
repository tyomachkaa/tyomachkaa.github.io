// A tool for mixing two tracks live (A-Frame). The place of a track tells how it sounds, so it can be chosen without listening:
//   direction = brightness, height = tempo, distance = energy, frame = genre; faded = tempo too far from what plays now
// In front of the user, and moving along: a DJ controller (two decks and a mixer) and the names of the rooms.
// A track is held and put on a deck. The sound is made by mixer.js, the beats are found by beats.js.
// On the first visit a short intro brings in the sortings one by one: genre, tempo, brightness, energy, then the decks.

const THREE = AFRAME.THREE;
// Where the tracks lie, in metres: energy from far to near, tempo from low to high, size of a cover; bench = scale of the bench.
// In AR everything is closer, because it stands in the user's own room.
const SPACES = {
  room: { near: 2.5, far: 9, low: 0.5, high: 2.6, size: 0.28, bench: 1 },
  ar: { near: 1.4, far: 3.2, low: 0.5, high: 2.2, size: 0.17, bench: 0.7 },
};
const TEMPO = { slow: 90, fast: 185 };                                // BPM at the bottom and at the top
const ARC = (330 / 180) * Math.PI;                                    // the tracks lie on this angle around the user
const EYE = 1.6;
const COME = { angle: 0.9, distance: 0.5 };  // in VR the bench comes along when the user looks or goes further away than this
const HOLD = { screen: 1.4, hand: 0.6 };  // a held track floats this far from the eye (screen) or the hand (VR and AR)
const MOVED = 0.05;    // a press becomes a move after this angle (radians)
const NEAR = 0.06;     // tempo at most 6 % away: shown fully; up to MATCH (mixer.js): a little faded
const LETTER = 0.019;
const COVER = 200;     // pixels of the picture of a track
const FRAME = 16;      // pixels of the coloured frame around it
const SHOWN = 8;       // seconds of music before and after the playhead on the screen of a deck

// The DJ controller: a desk that leans toward the user, with deck A on the left, the mixer in the middle and deck B on the
// right, as on the controllers DJs know. Things on it are measured from its middle, in metres: x to the right, y up along
// the desk, z out of it.
const DESK = { distance: 1.3, height: 0.92, lean: 60, width: 1.28, depth: 0.62 };  // lean: degrees from upright
const DECKS = [{ name: 'A', x: -0.43 }, { name: 'B', x: 0.43 }];
const SCREEN = { y: 0.14, width: 0.38, tall: 0.12, tilt: 35, strip: 0.18 };  // y: lower edge; strip: part with the whole track
const JOG = { y: -0.05, radius: 0.12, label: 0.045, turn: 1.8 };  // turn: seconds of music per turn, as on a record player
const BUTTONS = { y: -0.245, play: -0.13, drop: 0.12 };                // Play bottom left, Drop like a pad bottom right
const FADER = { y: -0.245, reach: 0.12 };                          // the crossfader moves this far to either side
const METER = { x: 0.17, y: -0.17, tall: 0.3 };                    // how loud each deck is, at the sides of the mixer
// The effects of each deck in the mixer, A left and B right of the middle: a filter knob and an echo button.
// reach: the pointer moves this far to turn the knob from the middle to one end.
const EFFECTS = { x: 0.075, knob: 0.085, radius: 0.032, reach: 0.1, middle: 0.12, echo: -0.045 };  // middle: catches the knob

// The intro. From the step `tempo` on, the height shows the tempo; from `brightness` on, the direction; and so on.
const STEP = { tempo: 1, brightness: 2, energy: 3, play: 4 };
const STEPS = [
  '1/5  GENRE\nWelcome! Every picture is a track.\nThe colour of its frame is its genre:\nevery genre has its own group here.\nLook around, point at a track to see it.',
  '2/5  TEMPO\nHeight = tempo. Watch the tracks move:\nslow ones go down, fast ones go up.\nThe rings show the beats per minute.',
  '3/5  BRIGHTNESS\nDirection = sound. Dark, deep tracks\ngo to the left, bright ones to the right.\nThe genres mix now: the sound counts.',
  '4/5  ENERGY\nDistance = energy. Calm tracks move\nfar away, energetic ones come close.\nNow every track is in its place.',
  '5/5  MIXING\nHold a track and put it on deck A, press\nPlay. Then put one on deck B and press\nPlay: it starts on the beat, at the same\ntempo. Move the crossfader from A to B.\nFilter and Echo in the middle change the\nsound. Drop = jump to the drop.\nFaded tracks are too far in tempo.',
];

// A point around the user: `angle` to the right of straight ahead, `distance` from the middle, `height` above the floor
const at = (angle, distance, height) => ({ x: distance * Math.sin(angle), y: height, z: -distance * Math.cos(angle) });
const facing = (angle, distance, height) => ({
  x: -THREE.MathUtils.radToDeg(Math.atan2(EYE - height, distance)), y: -THREE.MathUtils.radToDeg(angle), z: 0,
});
// A place on the bench, turned to the eye of the user
const around = (angle, distance, height) => ({ position: at(angle, distance, height), rotation: facing(angle, distance, height) });
const FLAT = { x: 0, y: 0, z: 0 };  // rotation of a text that lies on the desk

const cameraRotation = new THREE.Quaternion();
AFRAME.registerComponent('face-camera', {
  tick() {
    this.el.sceneEl.camera.getWorldQuaternion(cameraRotation);
    this.el.object3D.quaternion.copy(cameraRotation);
  },
});

AFRAME.registerComponent('live', {
  init() {
    this.bench = document.querySelector('#bench');
    fetch('tracks.json')
      .then((response) => { if (!response.ok) throw new Error(); return response.json(); })
      .then((data) => this.start(data))
      .catch((error) => {
        console.error(error);
        document.querySelector('#credit').textContent = 'No real tracks on this computer. Run analysis/fetch_jamendo_info.py and analysis/analyse_jamendo_tracks.py.';
      });
  },

  start(data) {
    this.startInside();
    this.genres = data.genres;
    this.room = null;          // the genre whose room is shown; null = the hall with all tracks
    this.held = null;          // the track in the user's hand
    this.sliding = null;       // the pointer that moves the crossfader
    this.turning = null;       // the filter knob that is being turned
    this.scrolling = null;     // the deck whose music is being moved by hand
    this.pointedLine = null;   // number of the deck the pointer is on
    this.wheeling = null;      // the deck that is being moved with the mouse wheel
    this.coming = true;        // in VR: is the bench on its way to the user?
    this.open = true;          // is the bench (desk, rooms, buttons) shown?
    this.hovered = null;
    this.note = '';
    this.copies = [];          // the covers on the records of the decks
    this.view = new THREE.Vector3();
    this.spot = new THREE.Vector3();
    this.drawn = 0;
    this.tracks = data.tracks;
    this.space = SPACES.room;
    this.step = this.seen() ? STEPS.length : 0;  // the step of the intro; STEPS.length = no intro
    this.buildCloud();
    this.buildBench();
    Mixer.onChange = () => this.refresh();
    ['enter-vr', 'exit-vr'].forEach((name) => this.el.sceneEl.addEventListener(name, () => this.changeSpace()));  // also for AR
    const room = document.querySelector('#room');
    room.addEventListener('enter', (event) => this.enter(event.detail.target));
    const show = () => this.enter(null);
    if (room.hasLoaded) show(); else room.addEventListener('loaded', show, { once: true });
  },

  // Started as an app (not as a page in the browser; only an app has this function): go into AR at once, or else into VR
  async startInside() {
    if (window.getDigitalGoodsService === undefined || !navigator.xr) return;
    const scene = this.el.sceneEl;
    if (!scene.renderStarted) await new Promise((go) => scene.addEventListener('renderstart', go, { once: true }));
    try {
      await scene.enterAR();
    } catch (error) {
      scene.enterVR();
    }
  },

  // Is the user inside (VR or AR), or in front of a screen? A-Frame also calls the full screen "vr-mode".
  inside() {
    const scene = this.el.sceneEl;
    return scene.is('ar-mode') || (scene.is('vr-mode') && AFRAME.utils.device.checkHeadsetConnected());
  },

  // After going into VR or AR, and after coming back
  changeSpace() {
    const space = this.el.sceneEl.is('ar-mode') ? SPACES.ar : SPACES.room;
    this.coming = true;
    if (space === this.space) return;
    this.space = space;
    this.bench.object3D.scale.setScalar(space.bench);
    this.stay.object3D.scale.setScalar(space.bench);
    this.arrange();
    this.refresh();
  },

  color(genre) {
    return `hsl(${Math.round((this.genres.indexOf(genre) / this.genres.length) * 360)}, 70%, 60%)`;
  },
  heightOf(bpm) {
    return this.space.low + ((bpm - TEMPO.slow) / (TEMPO.fast - TEMPO.slow)) * (this.space.high - this.space.low);
  },
  distanceOf(energy) {
    return this.space.far - energy * (this.space.far - this.space.near);
  },
  // The middle of the group of a genre at the beginning of the intro: the genres side by side around the user
  groupAngle(genre) {
    return ((this.genres.indexOf(genre) + 0.5) / this.genres.length - 0.5) * ARC;
  },

  // ---- the intro ----

  // Has this browser seen the intro already?
  seen() {
    try {
      return localStorage.getItem('live-intro') === 'seen';
    } catch (error) {
      return false;  // no storage allowed: show the intro
    }
  },

  // Go to a step of the intro; STEPS.length = the intro is over
  goTo(step) {
    this.step = step;
    if (step === STEP.play) this.open = true;
    if (step >= STEPS.length) {
      try {
        localStorage.setItem('live-intro', 'seen');
      } catch (error) {
        // without storage the intro comes again next time
      }
    }
    this.placeTracks();
    this.showScales();
    this.refresh();
  },

  // ---- what is built once ----

  buildCloud() {
    // The order of the tracks in their genre, slow to fast, for the groups at the beginning of the intro
    this.genreSizes = {};
    [...this.tracks].sort((one, other) => one.bpm - other.bpm).forEach((track) => {
      track.inGenre = this.genreSizes[track.genre] || 0;
      this.genreSizes[track.genre] = track.inGenre + 1;
    });
    this.tracks.forEach((track) => {
      track.card = this.addCard(this.el, this.space.size, track, { x: 0, y: 0, z: 0 });
      this.makeGrabbable(track.card, track, null);
    });
    this.hoverLabel = this.addLabel(this.el, '', { x: 0, y: 0, z: 0 }, '#ffffff', LETTER, 24);
    this.hoverLabel.setAttribute('visible', false);
    this.arrange();
    this.tracks.forEach((track) => track.card.object3D.position.copy(track.position));  // at once, without gliding
  },

  // Build the scales for this space and put the tracks in their places
  arrange() {
    const { near, far, high, size } = this.space;
    this.tracks.forEach((track) => {
      track.card.setAttribute('width', size);
      track.card.setAttribute('height', size);
    });
    if (this.scales) this.scales.remove();
    this.scales = this.add(this.el, 'a-entity', {});
    // Each scale in its own part, because the intro shows them one by one
    const part = () => this.add(this.scales, 'a-entity', {});
    this.parts = { genres: part(), tempo: part(), brightness: part(), energy: part() };
    const distance = far + 0.4;
    for (let bpm = 100; bpm <= TEMPO.fast; bpm += 20) {
      this.addRing(this.parts.tempo, distance, this.heightOf(bpm), '#aab0d8', 0.35);
      for (let quarter = 0; quarter < 4; quarter++) {
        this.addLabel(this.parts.tempo, `${bpm} BPM`, at((quarter / 4 + 1 / 24) * 2 * Math.PI, distance, this.heightOf(bpm)), '#8f96c0', LETTER * distance * 0.7, 8);
      }
    }
    [0, 0.25, 0.5, 0.75, 1].forEach((energy) => {
      const color = `hsl(${Math.round(220 + energy * 170) % 360}, 80%, 60%)`;
      this.addRing(this.parts.energy, this.distanceOf(energy), 0.02, color, 0.8);
      for (let sixth = 0; sixth < 6; sixth++) {
        const label = this.addLabel(this.parts.energy, `energy ${energy * 100} %`, at((sixth / 6 + 1 / 24) * 2 * Math.PI, this.distanceOf(energy), 0.04), color, size / 4, 12);
        label.addEventListener('object3dset', () => label.object3D.traverse((piece) => { piece.renderOrder = -1; }));
      }
    });
    // In AR there are no walls, which carry this scale otherwise (room.js)
    if (this.space === SPACES.ar) {
      for (let side = -5; side <= 5; side++) {
        const word = { '-5': 'dark sound', 0: 'medium sound', 5: 'bright sound' }[side] || 'sound';
        this.addLabel(this.parts.brightness, `${word} | ${Math.round((side / 11 + 0.5) * 100)} %`, at((side / 12) * 2 * Math.PI, distance, high + 0.15), '#ffffff', LETTER * distance, 20);
      }
    }
    // The name of every genre above its group, for the first steps of the intro
    const middle = (near + far) / 2;
    this.genres.forEach((genre) => {
      this.addLabel(this.parts.genres, genre, at(this.groupAngle(genre), middle, high + 0.3), this.color(genre), LETTER * middle * 1.6, 16);
    });
    this.placeTracks();
    this.showScales();
  },

  // Where every track goes now (tick() lets it glide there). At the beginning of the intro the tracks stand in groups by
  // genre, slow ones below; then height, direction and distance take over, one at each step.
  placeTracks() {
    const { near, far, low, high } = this.space;
    const column = ARC / this.genres.length / 7;  // six columns in the angle of a genre, with a gap to the next one
    this.tracks.forEach((track) => {
      const rows = Math.ceil(this.genreSizes[track.genre] / 6);
      const row = (high - low) / Math.max(6, rows);
      const group = {
        angle: this.groupAngle(track.genre) + ((track.inGenre % 6) - 2.5) * column,
        height: (low + high) / 2 + (Math.floor(track.inGenre / 6) - (rows - 1) / 2) * row,
      };
      const angle = this.step >= STEP.brightness ? (track.brightness - 0.5) * ARC : group.angle;
      const height = this.step >= STEP.tempo ? this.heightOf(track.bpm) : group.height;
      const distance = this.step >= STEP.energy ? this.distanceOf(track.energy) : (near + far) / 2;
      track.position = at(angle, distance, height);
    });
  },

  // The scales come with the steps of the intro
  showScales() {
    this.parts.genres.setAttribute('visible', this.step < STEP.brightness);
    this.parts.tempo.setAttribute('visible', this.step >= STEP.tempo);
    this.parts.brightness.setAttribute('visible', this.step >= STEP.brightness);
    this.parts.energy.setAttribute('visible', this.step >= STEP.energy);
    this.showRoom();
  },

  buildBench() {
    // The rooms
    this.roomSigns = [null, ...this.genres].map((genre, index, all) => {
      const sign = this.addSign(this.bench, around((index - (all.length - 1) / 2) * 0.15, 1.6, 1.15), 0.22, () => this.enter(genre), 0.016);
      return { genre, sign };
    });
    this.buildDesk();
    this.el.sceneEl.canvas.addEventListener('wheel', (event) => this.wheel(event), { passive: false });

    // Left of the desk: about the track the pointer is on. Right of it: buttons.
    this.info = this.addSign(this.bench, around(-0.72, 1.3, 0.97), 0.42, null, 0.016);
    const back = this.addSign(this.bench, around(0.72, 1.3, 0.97), 0.38, () => document.querySelector('#user').components.walk.backToMiddle());
    this.write(back, 'Back to the middle', '#30365f', '#ffffff');
    const intro = this.addSign(this.bench, around(0.72, 1.3, 0.87), 0.38, () => this.goTo(0));
    this.write(intro, 'Intro', '#30365f', '#ffffff');

    // What stays when the bench is hidden: a button to show it again, the credits and the intro. Hide and show also
    // with the space bar or the A or X button of a VR controller.
    this.stay = this.add(this.el, 'a-entity', {});
    this.openSign = this.addSign(this.stay, around(0.72, 1.3, 1.07), 0.38, () => this.openBench());
    window.addEventListener('keydown', (event) => {
      if (event.code !== 'Space') return;
      event.preventDefault();
      if (!event.repeat) this.openBench();
    });
    const user = document.querySelector('#user');
    ['abuttondown', 'xbuttondown'].forEach((name) => user.addEventListener(name, () => this.openBench()));
    // Artist and licence of what plays, also to be read in VR: on the front of the desk
    this.thanks = this.addSign(this.stay, around(0, 1.05, 0.5), 1, null);
    this.introSign = this.addSign(this.stay, {}, 0.9, null);
    this.nextSign = this.addSign(this.stay, {}, 0.26, () => this.goTo(this.step + 1));
    this.skipSign = this.addSign(this.stay, {}, 0.26, () => this.goTo(STEPS.length));
  },

  // The DJ controller: a desk with two decks and the mixer between them
  buildDesk() {
    this.desk = this.add(this.bench, 'a-entity', { position: at(0, DESK.distance, DESK.height), rotation: { x: -DESK.lean, y: 0, z: 0 } });
    this.add(this.desk, 'a-box', { width: DESK.width, height: DESK.depth, depth: 0.04, position: { x: 0, y: 0, z: -0.02 }, material: { color: '#141724', roughness: 0.8 } });
    const record = this.recordPicture();

    this.decks = DECKS.map((deck, index) => {
      const panel = (width) => this.add(this.desk, 'a-plane', { width, height: DESK.depth - 0.03, position: { x: deck.x, y: 0, z: 0.001 }, material: { color: '#1c2033', shader: 'flat' } });
      panel(0.4);
      this.addLabel(this.desk, deck.name, { x: deck.x - 0.165, y: 0.07, z: 0.002 }, '#ffffff', 0.05, 2, FLAT);  // wrap 2: a wide letter does not fit into 1
      // The mouse wheel moves the music of the deck the pointer is on
      const pointed = (element) => {
        element.addEventListener('mouseenter', () => { this.pointedLine = index; });
        element.addEventListener('mouseleave', () => { if (this.pointedLine === index) this.pointedLine = null; });
      };

      // The screen, raised toward the user. Pull its picture to move the music; press its lower strip to jump there.
      const canvas = document.createElement('canvas');
      canvas.width = 1024;
      canvas.height = 320;
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      const stand = this.add(this.desk, 'a-entity', { position: { x: deck.x, y: SCREEN.y, z: 0.002 }, rotation: { x: SCREEN.tilt, y: 0, z: 0 } });
      const screen = this.add(stand, 'a-entity', { position: { x: 0, y: SCREEN.tall / 2, z: 0 } });
      screen.setObject3D('mesh', new THREE.Mesh(new THREE.PlaneGeometry(SCREEN.width, SCREEN.tall), new THREE.MeshBasicMaterial({ map: texture })));
      screen.classList.add('clickable');
      screen.addEventListener('mousedown', (event) => this.startScroll(index, event.detail.cursorEl, event.detail.intersection.uv.y < SCREEN.strip ? 'jump' : 'pull'));
      pointed(screen);

      // The jog wheel: a metal ring and a record that turns with the music. Turning it by hand moves the music.
      this.add(this.desk, 'a-cylinder', { radius: JOG.radius, height: 0.016, rotation: '90 0 0', position: { x: deck.x, y: JOG.y, z: 0.008 }, material: { color: '#9aa0b8', metalness: 0.5, roughness: 0.4 } });
      const disc = this.add(this.desk, 'a-circle', { radius: JOG.radius - 0.012, position: { x: deck.x, y: JOG.y, z: 0.017 }, material: { color: '#ffffff', shader: 'flat' } });
      this.paint(disc, record);
      disc.classList.add('clickable');
      disc.addEventListener('mousedown', (event) => this.startScroll(index, event.detail.cursorEl, 'jog'));
      pointed(disc);

      const key = (x, width, action) => this.addSign(this.desk, { position: { x: deck.x + x, y: BUTTONS.y, z: 0.004 } }, width, () => { Mixer.wake(); action(); });
      const play = key(BUTTONS.play, 0.1, () => Mixer.toggle(index));
      const drop = key(BUTTONS.drop, 0.12, () => Mixer.drop(index));

      // The level meter of this deck, in the mixer
      const x = Math.sign(deck.x) * METER.x;
      this.add(this.desk, 'a-plane', { width: 0.022, height: METER.tall, position: { x, y: METER.y + METER.tall / 2, z: 0.002 }, material: { color: '#05060c', shader: 'flat' } });
      const meter = this.add(this.desk, 'a-plane', { width: 0.014, height: METER.tall, position: { x, y: METER.y, z: 0.003 }, material: { color: '#45d483', shader: 'flat' } });

      // Its effects in the mixer. The filter knob: to the left the highs go, to the right the lows; it catches in the middle.
      const column = Math.sign(deck.x) * EFFECTS.x;
      const knob = this.add(this.desk, 'a-entity', { position: { x: column, y: EFFECTS.knob, z: 0.012 } });  // turns
      const cap = this.add(knob, 'a-cylinder', { radius: EFFECTS.radius, height: 0.024, rotation: '90 0 0', material: { color: '#3a4060' } });
      this.add(knob, 'a-plane', { width: 0.006, height: EFFECTS.radius, position: { x: 0, y: EFFECTS.radius / 2, z: 0.0125 }, material: { color: '#ffffff', shader: 'flat' } });
      cap.classList.add('clickable');
      cap.addEventListener('mousedown', (event) => this.startTurn(index, event.detail.cursorEl));
      [['LOW', -1], ['HIGH', 1]].forEach(([word, side]) => this.addLabel(this.desk, word, { x: column + side * 0.04, y: EFFECTS.knob + 0.032, z: 0.002 }, '#8f96c0', 0.009, 5, FLAT));
      this.addLabel(this.desk, `FILTER ${deck.name}`, { x: column, y: EFFECTS.knob - 0.052, z: 0.002 }, '#8f96c0', 0.009, 9, FLAT);
      const echo = this.addSign(this.desk, { position: { x: column, y: EFFECTS.echo, z: 0.004 } }, 0.11, () => Mixer.toggleEcho(index));
      return { canvas, texture, screen, disc, play, drop, meter, knob, echo, label: null };
    });

    // The mixer in the middle: the tempo of the mix, the effects of each deck (built above), the crossfader
    this.add(this.desk, 'a-plane', { width: 0.42, height: DESK.depth - 0.03, position: { x: 0, y: 0, z: 0.001 }, material: { color: '#22273d', shader: 'flat' } });
    this.mixSign = this.addSign(this.desk, { position: { x: 0, y: 0.215, z: 0.004 } }, 0.28, null);
    this.add(this.desk, 'a-plane', { width: 2 * FADER.reach + 0.03, height: 0.012, position: { x: 0, y: FADER.y, z: 0.002 }, material: { color: '#05060c', shader: 'flat' } });
    DECKS.forEach((deck) => this.addLabel(this.desk, deck.name, { x: Math.sign(deck.x) * (FADER.reach + 0.045), y: FADER.y - 0.014, z: 0.002 }, '#ffffff', 0.028, 2, FLAT));
    this.knob = this.add(this.desk, 'a-box', { width: 0.03, height: 0.05, depth: 0.02, position: { x: 0, y: FADER.y, z: 0.01 }, material: { color: '#d8dcef' } });
    this.knob.classList.add('clickable');
    this.knob.addEventListener('mousedown', (event) => {
      Mixer.wake();
      this.sliding = event.detail.cursorEl;
      this.look(false);
      this.sliding.addEventListener('mouseup', () => { this.sliding = null; this.look(true); }, { once: true });
    });
  },

  // A new element in `parent`
  add(parent, tag, attributes) {
    const element = document.createElement(tag);
    Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
    parent.appendChild(element);
    return element;
  },

  // Put a picture on an element. Done with THREE directly, because A-Frame 1.8 keeps only one texture for all canvases.
  paint(element, picture) {
    const put = () => {
      const mesh = element.getObject3D('mesh');
      if (!mesh) return;  // taken away again before it was ready
      mesh.material.map = picture;
      mesh.material.needsUpdate = true;
    };
    if (element.hasLoaded) put(); else element.addEventListener('loaded', put, { once: true });
  },

  // A track as a record cover in a frame of the colour of its genre (`round`: as the label of a record).
  // Until the cover is there (or if there is none), the title.
  addCard(parent, size, track, position, round) {
    const shape = round ? { radius: size / 2 } : { width: size, height: size };
    const card = this.add(parent, round ? 'a-circle' : 'a-plane', { ...shape, position, material: { shader: 'flat', side: 'double' } });
    this.paint(card, this.pictureOf(track));
    return card;
  },

  // The picture on the card, painted once for every track
  pictureOf(track) {
    if (track.picture) return track.picture;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = COVER;
    const pen = canvas.getContext('2d');
    pen.fillStyle = this.color(track.genre);
    pen.fillRect(0, 0, COVER, COVER);
    pen.fillStyle = '#0b0d17';
    pen.font = 'bold 20px sans-serif';
    pen.textAlign = 'center';
    track.title.split(' ').slice(0, 5).forEach((word, row) => pen.fillText(word, COVER / 2, 50 + row * 24, COVER - 2 * FRAME));
    const picture = new THREE.CanvasTexture(canvas);
    picture.colorSpace = THREE.SRGBColorSpace;
    track.picture = picture;
    if (track.cover) {
      const image = new Image();
      image.crossOrigin = 'anonymous';  // needed to use the picture in 3D
      image.onload = () => {
        pen.drawImage(image, FRAME, FRAME, COVER - 2 * FRAME, COVER - 2 * FRAME);
        picture.needsUpdate = true;
      };
      image.src = track.cover;
    }
    return picture;
  },

  // The record on a jog wheel: grooves, and a white line to see it turn
  recordPicture() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const pen = canvas.getContext('2d');
    pen.fillStyle = '#101014';
    pen.fillRect(0, 0, 256, 256);
    pen.strokeStyle = '#2c2c36';
    pen.lineWidth = 2;
    for (let radius = 50; radius < 128; radius += 7) {
      pen.beginPath();
      pen.arc(128, 128, radius, 0, 2 * Math.PI);
      pen.stroke();
    }
    pen.fillStyle = '#ffffff';
    pen.fillRect(124, 0, 8, 50);
    const picture = new THREE.CanvasTexture(canvas);
    picture.colorSpace = THREE.SRGBColorSpace;
    return picture;
  },

  // Turn a card to the user, without tilting it
  turn(card, x, z) {
    card.object3D.rotation.set(0, Math.atan2(this.spot.x - x, this.spot.z - z), 0);
  },

  addRing(parent, distance, height, color, opacity) {
    const points = [];
    for (let step = 0; step <= 96; step++) {
      const point = at((step / 96) * 2 * Math.PI, distance, height);
      points.push(new THREE.Vector3(point.x, point.y, point.z));
    }
    parent.object3D.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color, transparent: true, opacity })));
  },

  // Text. In the cloud it faces the viewer; on the bench it gets a fixed `rotation`.
  addLabel(parent, text, position, color, letter, wrap, rotation) {
    const label = document.createElement('a-text');
    const values = { value: text, align: 'center', baseline: 'bottom', color, 'wrap-count': wrap, width: letter * wrap, position };
    Object.entries(values).forEach(([name, value]) => label.setAttribute(name, value));
    if (rotation) label.setAttribute('rotation', rotation);
    else label.setAttribute('face-camera', '');
    parent.appendChild(label);
    return label;
  },

  // A flat sign; with `onClick` it is a button. `spot` = { position, rotation }: around() gives one on the bench.
  // write() gives it its text. `letter` = width of a letter.
  addSign(parent, spot, width, onClick, letter = 0.02) {
    const sign = this.add(parent, 'a-entity', spot);
    Object.assign(sign, { width, letter, button: Boolean(onClick) });
    if (onClick) {
      sign.classList.add('clickable');
      sign.addEventListener('click', onClick);
    }
    return sign;
  },

  write(sign, text, plate, ink) {
    const key = text + plate + ink;
    if (sign.shown === key) return;  // nothing new
    sign.shown = key;
    sign.setAttribute('text', { value: text, align: 'center', color: ink, width: sign.width * 0.95, wrapCount: Math.round(sign.width / sign.letter) });
    sign.setAttribute('geometry', { primitive: 'plane', width: sign.width, height: 2.5 * sign.letter * text.split('\n').length + 0.03 });
    sign.setAttribute('material', { color: plate, shader: 'flat', opacity: 0.9, transparent: true });
  },

  // Show or hide a sign. A hidden button cannot be pressed (the pointers also meet things that are not seen).
  showSign(sign, on) {
    sign.setAttribute('visible', on);
    sign.classList.toggle('clickable', on && sign.button);
  },

  // ---- what the user does ----

  look(on) {
    document.querySelector('#camera').setAttribute('look-controls', 'enabled', on);  // off: the mouse moves a thing, not the view
  },

  openBench() {
    if (this.held || this.sliding || this.scrolling || this.turning) return;
    this.open = !this.open;
    this.refresh();
  },

  // Go into the room of a genre; null = the hall
  enter(genre) {
    this.room = genre;
    document.querySelector('#user').components.walk.backToMiddle();
    this.showRoom();
    this.refresh();
  },

  // Walls, doors and the scale on the walls. In AR there are none (index.html hides them); the rooms are changed with the
  // names on the bench.
  showRoom() {
    const room = document.querySelector('#room').components.room;
    if (!room) return;  // not built yet; start() calls enter() when it is
    room.show(this.room, this.genres, (name) => this.color(name), this.space !== SPACES.ar);
    room.showScale(this.step >= STEP.brightness);
  },

  // `home` says where the card is: null = in the cloud, { line: 0 or 1 } = on deck A or B
  makeGrabbable(card, track, home) {
    card.classList.add('clickable');
    card.addEventListener('mousedown', (event) => this.grab(card, track, home, event.detail.cursorEl));
    card.addEventListener('mouseenter', () => this.hover(track, home));
    card.addEventListener('mouseleave', () => this.hover(null, home));
  },

  hover(track, home) {
    if (this.held) return;
    if (this.hovered) this.hovered.card.object3D.scale.setScalar(1);
    this.hovered = track;
    if (track && !home) track.card.object3D.scale.setScalar(1.5);
    this.hoverLabel.setAttribute('visible', track !== null && !home);
    if (track && !home) {
      const distance = this.el.sceneEl.camera.getWorldPosition(new THREE.Vector3()).distanceTo(track.position);
      this.hoverLabel.setAttribute('value', `${track.title}\n${track.bpm} BPM, brightness ${Math.round(track.brightness * 100)} %`);
      this.hoverLabel.setAttribute('width', LETTER * distance * 24);
      this.hoverLabel.setAttribute('position', { x: track.position.x, y: track.position.y + this.space.size * 0.93, z: track.position.z });
    }
    this.showInfo();
  },

  grab(card, track, home, pointer) {
    Mixer.wake();
    if (this.held) return;  // the other hand already holds a track
    const ray = pointer.components.raycaster.raycaster.ray;
    const distance = ray.origin.distanceTo(card.object3D.getWorldPosition(new THREE.Vector3()));
    this.held = { card, track, home, pointer, distance, direction: ray.direction.clone(), moved: false };
    this.hoverLabel.setAttribute('visible', false);
    this.look(false);
    pointer.addEventListener('mouseup', () => this.release(), { once: true });
  },

  release() {
    const { track, home, moved, pointer } = this.held;
    const target = moved ? this.targetOf(pointer) : home;
    this.held = null;
    this.look(true);
    this.note = '';
    if (moved) this.put(track, home, target);
    this.refresh();
  },

  // Put a track that came from `home` to `target`; null = back into the cloud (taken off its deck)
  put(track, home, target) {
    if (home && target && home.line === target.line) return;
    if (target) {
      const line = Mixer.lines[target.line];
      if (Mixer.isPlaying(line) && Mixer.shareOf(target.line) > 0.2) {
        this.note = `Deck ${DECKS[target.line].name} is playing.\nUse deck ${DECKS[1 - target.line].name}.`;
        return;
      }
      if (home) Mixer.clear(home.line);
      Mixer.load(target.line, track);
    } else if (home) {
      Mixer.clear(home.line);
    }
  },

  // What a pointer with a track is over: { line } (anywhere on a deck) or null
  targetOf(pointer) {
    const { x, y } = this.onPlane(pointer, this.desk);
    if (Math.abs(y) > DESK.depth / 2 + 0.1) return null;
    const line = DECKS.findIndex((deck) => Math.abs(x - deck.x) < 0.22);
    return line >= 0 ? { line } : null;
  },

  // Where the ray of a pointer meets the flat side of an entity (its z = 0), in the entity's own measures
  onPlane(pointer, entity) {
    entity.object3D.updateWorldMatrix(true, false);
    const ray = pointer.components.raycaster.raycaster.ray.clone().applyMatrix4(entity.object3D.matrixWorld.clone().invert());
    const steps = -ray.origin.z / (ray.direction.z || 1e-6);
    return ray.origin.addScaledVector(ray.direction, steps);
  },

  // Turning a filter knob: the pointer moves to the side
  startTurn(index, pointer) {
    Mixer.wake();
    if (this.turning) return;
    this.turning = { index, pointer, x: this.onPlane(pointer, this.desk).x, value: Mixer.lines[index].filtered };
    this.look(false);
    pointer.addEventListener('mouseup', () => { this.turning = null; this.look(true); }, { once: true });
  },

  // Moving the music of a deck by hand, in one of three ways (`kind`): 'pull' the picture on its screen, 'jump' to a place
  // of the whole track on the lower strip of the screen, or turn the record ('jog').
  startScroll(index, pointer, kind) {
    Mixer.wake();
    if (this.scrolling || this.wheeling || !Mixer.canStart(index)) return;
    this.scrolling = { index, kind, pointer, moved: false, turned: 0 };
    Object.assign(this.scrolling, this.grip(this.scrolling));
    this.look(false);
    pointer.addEventListener('mouseup', () => {
      this.moveScroll();
      const { moved } = this.scrolling;
      this.scrolling = null;
      this.look(true);
      if (moved) Mixer.letGo(index);
    }, { once: true });
  },

  // Where the pointer holds a deck: along its screen (x, metres from the middle) and around its jog wheel (angle)
  grip(scroll) {
    const point = this.onPlane(scroll.pointer, this.desk);
    return {
      x: this.onPlane(scroll.pointer, this.decks[scroll.index].screen).x,
      angle: Math.atan2(point.y - JOG.y, point.x - DECKS[scroll.index].x),
    };
  },

  moveScroll() {
    const scroll = this.scrolling;
    const line = Mixer.lines[scroll.index];
    if (!Mixer.canStart(scroll.index)) return;  // the track was taken away
    const { x, angle } = this.grip(scroll);
    scroll.turned += Math.atan2(Math.sin(angle - scroll.angle), Math.cos(angle - scroll.angle));  // also past half a turn
    scroll.angle = angle;
    if (!scroll.moved) {
      const still = scroll.kind === 'jog' ? Math.abs(scroll.turned) < 0.1 : Math.abs(x - scroll.x) < 0.01;
      if (scroll.kind !== 'jump' && still) return;  // only a press
      scroll.moved = true;
      Mixer.hold(scroll.index);
      scroll.cue = line.cue;
    }
    const seconds = {
      pull: scroll.cue - ((x - scroll.x) / SCREEN.width) * 2 * SHOWN,  // the music moves with the hand
      jump: (x / SCREEN.width + 0.5) * line.buffer.duration,           // the place pointed at in the whole track
      jog: scroll.cue - (scroll.turned / (2 * Math.PI)) * JOG.turn,    // clockwise = forward, as with a record
    };
    Mixer.scroll(scroll.index, seconds[scroll.kind]);
  },

  // The mouse wheel over a deck: one notch = one beat. The deck plays on when the wheel has been still for a moment.
  wheel(event) {
    const index = this.pointedLine;
    if (index === null || this.scrolling || !Mixer.canStart(index)) return;
    event.preventDefault();
    const line = Mixer.lines[index];
    if (!this.wheeling) {
      Mixer.hold(index);
      this.wheeling = { index };
    }
    if (this.wheeling.index !== index) return;  // the other deck has not been let go yet
    Mixer.scroll(index, line.cue + ((event.deltaY / 100) * 60) / line.beats.bpm);
    clearTimeout(this.wheeling.timer);
    this.wheeling.timer = setTimeout(() => { this.wheeling = null; Mixer.letGo(index); }, 250);
  },

  // ---- every frame ----

  tick(time) {
    if (!this.decks) return;
    const camera = this.el.sceneEl.camera;
    camera.getWorldPosition(this.spot);
    // Hidden = invisible and so far below the floor that no pointer reaches it. A track in the hand brings the bench
    // back for that time, so that it can be put down. In the intro the bench comes with the step about mixing.
    const shown = this.step >= STEP.play && (this.open || (this.held !== null && this.held.moved));
    this.bench.object3D.visible = shown;
    this.follow(camera);
    this.bench.object3D.position.copy(this.stay.object3D.position);
    this.bench.object3D.rotation.y = this.stay.object3D.rotation.y;
    if (!shown) this.bench.object3D.position.y = -100;
    const room = document.querySelector('#room').components.room;
    const door = room && room.backDoor && room.doorAt(this.spot);
    if (door && !this.held) this.enter(door.target);

    // The tracks glide to their places (in the intro they move from step to step)
    const held = this.held;
    this.tracks.forEach((track) => {
      const card = track.card.object3D;
      if (!held || held.card !== track.card) card.position.lerp(track.position, 0.06);
      this.turn(track.card, card.position.x, card.position.z);
    });
    if (held) {
      const ray = held.pointer.components.raycaster.raycaster.ray;
      if (ray.direction.angleTo(held.direction) > MOVED) held.moved = true;
      if (held.moved) {
        const wanted = this.inside() ? HOLD.hand * this.space.bench : HOLD.screen;
        held.distance += (wanted - held.distance) * 0.2;
        const point = ray.origin.clone().addScaledVector(ray.direction, held.distance);
        held.card.parentNode.object3D.worldToLocal(point);
        held.card.object3D.position.copy(point);
        if (!held.home) {
          this.turn(held.card, point.x, point.z);
          held.card.object3D.scale.setScalar(0.6);  // small, so that it does not hide the place it is put on
        }
      }
    }
    if (this.sliding) Mixer.setFader((this.onPlane(this.sliding, this.desk).x / FADER.reach + 1) / 2);  // the knob follows the pointer
    if (this.scrolling) this.moveScroll();
    if (this.turning) {
      const { index, pointer, x, value } = this.turning;
      const wanted = value + (this.onPlane(pointer, this.desk).x - x) / EFFECTS.reach;
      Mixer.setFilter(index, Math.abs(wanted) < EFFECTS.middle ? 0 : Math.max(-1, Math.min(1, wanted)));  // near the middle: off
    }
    this.knob.object3D.position.x = (Mixer.fader * 2 - 1) * FADER.reach;
    this.decks.forEach((deck, index) => { deck.knob.object3D.rotation.z = -Mixer.lines[index].filtered * 0.75 * Math.PI; });

    // The records turn with the music; the level meters and the cards of the playing tracks beat with it
    Mixer.lines.forEach((line, index) => {
      const deck = this.decks[index];
      const playing = Mixer.isPlaying(line);
      const position = playing ? Mixer.position(line) : line.cue || 0;
      const angle = -(position / JOG.turn) * 2 * Math.PI;
      deck.disc.object3D.rotation.z = angle;
      if (deck.label) deck.label.object3D.rotation.z = angle;
      let level = 0;
      if (playing) {
        const beats = ((position - line.beats.start) * line.beats.bpm) / 60;
        const pulse = Math.exp(-4 * (beats - Math.floor(beats)));
        line.track.card.object3D.scale.setScalar(1.2 + 0.4 * pulse);
        level = Mixer.shareOf(index) * (0.6 + 0.4 * pulse);
      }
      deck.meter.object3D.scale.y = Math.max(0.001, level);
      deck.meter.object3D.position.y = METER.y + (level * METER.tall) / 2;
    });

    if (time - this.drawn > 50) {
      this.drawn = time;
      this.decks.forEach((deck, index) => this.drawScreen(deck, Mixer.lines[index], DECKS[index].name));
      const tempo = Math.round(Mixer.tempo || 0);
      if (tempo !== this.tempoShown) {
        this.tempoShown = tempo;
        this.refresh();
      }
    }
  },

  // The bench comes along with the user. On a screen it is always in front. In VR and AR it holds still, so that the user can look
  // and lean around it, and comes only when the user looks or goes away from it; then also to the height of the eyes.
  follow(camera) {
    const place = this.stay.object3D;
    const busy = this.held || this.sliding || this.scrolling || this.turning;
    camera.getWorldDirection(this.view);
    const wanted = Math.atan2(-this.view.x, -this.view.z);
    const turn = Math.atan2(Math.sin(wanted - place.rotation.y), Math.cos(wanted - place.rotation.y));
    if (!this.inside()) {
      place.position.set(this.spot.x, 0, this.spot.z);
      if (!busy) place.rotation.y += turn * 0.1;
      return;
    }
    const goal = new THREE.Vector3(this.spot.x, this.spot.y - EYE * this.space.bench, this.spot.z);
    const away = place.position.distanceTo(goal);
    if (Math.abs(turn) > COME.angle || away > COME.distance * this.space.bench) this.coming = true;
    if (!this.coming || busy) return;
    place.position.lerp(goal, 0.1);
    place.rotation.y += turn * 0.1;
    if (Math.abs(turn) < 0.05 && away < 0.05) this.coming = false;
  },

  // The screen of a deck. Above: name and tempo of the track. In the middle: the music around the playhead, with its bars
  // (bright), beats (dark) and drops (orange). Below: the whole track.
  drawScreen(deck, line, name) {
    const key = [line.state, line.track && line.track.id, line.cue, Mixer.fader, Mixer.tempo].join();
    if (line.state !== 'playing' && deck.drawnFor === key) return;  // nothing moves
    deck.drawnFor = key;
    const pen = deck.canvas.getContext('2d');
    const { width, height } = deck.canvas;
    const top = 96;                                   // two rows of text
    const strip = Math.round(height * SCREEN.strip);  // the whole track
    const wave = height - top - strip;                // the music around the playhead
    pen.fillStyle = '#05060c';
    pen.fillRect(0, 0, width, height);
    const words = { empty: `Deck ${name}: put a track here`, loading: 'Loading and looking for the beats ...', failed: 'This track cannot be loaded' }[line.state];
    if (words) {
      pen.fillStyle = '#aab0d8';
      pen.font = 'bold 46px sans-serif';
      pen.fillText(words, 30, height / 2 + 16, width - 60);
      deck.texture.needsUpdate = true;
      return;
    }
    const { beats, track } = line;
    const position = line.state === 'playing' ? Math.max(0, Mixer.position(line)) : line.cue;
    const beat = 60 / beats.bpm;

    // Name and tempo; "> 126.0" = the tempo it plays at in the mix
    pen.fillStyle = '#ffffff';
    pen.font = 'bold 34px sans-serif';
    pen.fillText(`${name}   ${track.title}`, 16, 38, width - 32);
    const parts = [`${beats.bpm.toFixed(1)} BPM`];
    if (Mixer.tempo && Mixer.matches(line) && Math.abs(Mixer.tempo - beats.bpm) > 0.05) parts[0] += ` > ${Mixer.tempo.toFixed(1)}`;
    const next = beats.drops.find((drop) => drop > position);
    if (next !== undefined) parts.push(`drop in ${Math.ceil((next - position) / beat / 4 - 0.01)} bars`);
    pen.fillStyle = '#aab0d8';
    pen.font = '30px sans-serif';
    pen.fillText(parts.join('   |   '), 16, 82);

    const pixels = width / (2 * SHOWN);  // per second
    const xOf = (seconds) => width / 2 + (seconds - position) * pixels;
    for (let k = Math.max(0, Math.ceil((position - SHOWN - beats.start) / beat)); beats.start + k * beat < position + SHOWN; k++) {
      pen.fillStyle = k % 4 === 0 ? '#666d99' : '#262b45';
      pen.fillRect(xOf(beats.start + k * beat), top, 2, wave);
    }
    pen.fillStyle = this.color(track.genre);
    for (let x = 0; x < width; x += 4) {
      const frame = Math.floor((position + (x - width / 2) / pixels) * FRAMES);
      const tall = Math.min(1, (beats.level[frame] || 0) / beats.top) * wave * 0.9;
      pen.fillRect(x, top + (wave - tall) / 2, 3, tall);
    }
    const total = line.buffer.duration;
    for (let x = 0; x < width; x += 2) {
      const frame = Math.floor((x / width) * total * FRAMES);
      let most = 0;
      for (let i = 0; i < 100; i += 10) most = Math.max(most, beats.level[frame + i] || 0);
      const tall = Math.min(1, most / beats.top) * (strip - 4);
      pen.fillRect(x, height - tall, 2, tall);
    }
    pen.fillStyle = '#ffa030';
    beats.drops.forEach((drop) => {
      pen.fillRect(xOf(drop) - 3, top, 6, wave);
      pen.fillRect((drop / total) * width - 2, height - strip, 4, strip);
    });
    pen.fillStyle = '#ffffff';
    pen.fillRect(width / 2 - 2, top, 4, wave);
    pen.fillRect((position / total) * width - 2, height - strip, 4, strip);

    // Warnings, in red
    const warnings = [];
    if (!Mixer.matches(line)) warnings.push('TEMPO TOO FAR');
    if (Mixer.shareOf(Mixer.lines.indexOf(line)) < 0.05) warnings.push('NOT HEARD: MOVE THE CROSSFADER');
    if (beats.sure < UNSURE) warnings.push('BEAT UNSURE');
    if (warnings.length) {
      const text = warnings.join(' - ');
      pen.font = 'bold 28px sans-serif';
      pen.fillStyle = '#000000c0';
      pen.fillRect(0, top + wave - 40, pen.measureText(text).width + 20, 40);
      pen.fillStyle = '#ff7a6a';
      pen.fillText(text, 10, top + wave - 11);
    }
    deck.texture.needsUpdate = true;
  },

  // ---- after every change ----

  refresh() {
    if (!this.decks) return;
    this.decks.forEach((deck) => { deck.drawnFor = null; });  // draw both screens again
    this.tracks.forEach((track) => {
      const shown = this.room === null || track.genre === this.room;
      const apart = Mixer.tempo ? Math.abs(Mixer.tempo / track.bpm - 1) : 0;
      const opacity = apart > MATCH ? 0.15 : apart > NEAR ? 0.55 : 1;
      track.card.setAttribute('visible', shown);
      track.card.classList.toggle('clickable', shown);
      const material = track.card.getObject3D('mesh') && track.card.getObject3D('mesh').material;
      if (material && material.opacity !== opacity) {
        material.opacity = opacity;
        material.transparent = opacity < 1;
        material.needsUpdate = true;
      }
      if (this.held && this.held.card === track.card) return;
      track.card.object3D.scale.setScalar(1);
    });

    // The covers on the records of the decks; while one of them is in the hand, they stay as they are
    if (!this.held || !this.held.home) {
      this.copies.forEach((copy) => copy.card.remove());
      this.copies = [];
      Mixer.lines.forEach((line, index) => {
        const deck = this.decks[index];
        deck.label = null;
        if (!line.track) return;
        const home = { line: index };
        deck.label = this.addCard(this.desk, 2 * JOG.label, line.track, { x: DECKS[index].x, y: JOG.y, z: 0.018 }, true);
        this.makeGrabbable(deck.label, line.track, home);
        this.copies.push({ card: deck.label, home });
      });
    }

    this.decks.forEach((deck, index) => {
      const can = Mixer.canStart(index);
      const ink = can ? '#ffffff' : '#6a7098';
      this.write(deck.play, Mixer.isPlaying(Mixer.lines[index]) ? 'Pause' : 'Play', can ? '#2e8f55' : '#262a40', ink);
      this.write(deck.drop, 'Drop', can ? '#b8641a' : '#262a40', ink);
      this.write(deck.echo, 'Echo', Mixer.lines[index].echo ? '#1aa3b8' : '#30365f', '#ffffff');
    });
    this.write(this.mixSign, Mixer.tempo ? `MIX ${Math.round(Mixer.tempo)} BPM` : 'MIX', '#05060c', '#7dffb0');
    this.write(this.openSign, this.open ? 'Hide deck' : 'Show deck', '#30365f', '#ffffff');
    this.showSign(this.openSign, this.step >= STEP.play);
    this.roomSigns.forEach(({ genre, sign }) => {
      const plate = genre === this.room ? '#ffffff' : genre ? this.color(genre) : '#8f96c0';
      this.write(sign, genre || 'Hall', plate, '#0b0d17');
    });
    this.showIntro();
    this.showInfo();
  },

  // The sign of the intro with its two buttons. Without the desk it stands low, out of the way of the tracks; with the desk
  // (last step) above it.
  showIntro() {
    const on = this.step < STEPS.length;
    [this.introSign, this.nextSign, this.skipSign].forEach((sign) => this.showSign(sign, on));
    if (!on) return;
    const height = this.step < STEP.play ? 0.8 : 1.64;
    const put = (sign, angle, up) => {
      const spot = around(angle, 1.5, height + up);
      sign.setAttribute('position', spot.position);
      sign.setAttribute('rotation', spot.rotation);
    };
    put(this.introSign, 0, 0);
    put(this.nextSign, 0.42, 0.055);
    put(this.skipSign, 0.42, -0.055);
    this.write(this.introSign, STEPS[this.step], '#000000', '#ffffff');
    this.write(this.nextSign, this.step === STEPS.length - 1 ? 'Start mixing' : 'Next >', '#3b46a0', '#ffffff');
    this.write(this.skipSign, 'Skip intro', '#30365f', '#ffffff');
  },

  showInfo() {
    const track = this.hovered;
    const lines = track
      ? [track.title.slice(0, 26), track.artist.slice(0, 26), `${track.genre} | ${track.bpm} BPM`, `energy ${Math.round(track.energy * 100)} %, bright ${Math.round(track.brightness * 100)} %`]
      : [this.room ? `${this.room} room` : 'Hall: all genres', 'Point at a track'];
    if (this.note) lines.push(this.note);
    this.write(this.info, lines.join('\n'), '#000000', '#ffffff');
    this.showCredit();
  },

  // Artist, licence and links of the tracks that play. Texts from Jamendo are put on the page as plain text, never as HTML.
  showCredit() {
    const playing = Mixer.lines.filter((line) => Mixer.isPlaying(line)).map((line) => line.track);
    const key = playing.map((track) => track.id).join();
    if (key === this.credited) return;
    this.credited = key;
    this.write(this.thanks, playing.map((track) => `${track.title} - ${track.artist}`.slice(0, 48) + `\nJamendo.com, licence CC ${track.licence.toUpperCase()}`).join('\n') || 'Music: Jamendo.com', '#000000', '#c8cce0');
    const credit = document.querySelector('#credit');
    credit.replaceChildren();
    playing.forEach((track) => {
      const row = document.createElement('div');
      const link = (text, address) => Object.assign(document.createElement('a'), { textContent: text, href: address, target: '_blank', rel: 'noopener' });
      row.append(`"${track.title}" by ${track.artist}, from `, link('Jamendo', track.page), ', licence ', link(`CC ${track.licence.toUpperCase()}`, track.licence_link));
      credit.append(row);
    });
  },
});
