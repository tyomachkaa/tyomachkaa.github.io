// A tool for mixing two tracks live (A-Frame). The place of a track tells how it sounds, so it can be chosen without listening:
//   direction = brightness, height = tempo, distance = energy, frame = genre; faded = tempo too far from what plays now
// In front of the user, and moving along: two track lines (A and B), a crossfader, a pocket for later, and the names of the rooms.
// A track is held and put on a line or into the pocket. The sound is made by mixer.js, the beats are found by beats.js.

const THREE = AFRAME.THREE;
// Where the tracks lie, in metres: energy from far to near, tempo from low to high, size of a cover; bench = scale of the bench.
// In AR everything is closer, because it stands in the user's own room.
const SPACES = {
  room: { near: 2.5, far: 9, low: 0.5, high: 2.6, size: 0.28, bench: 1 },
  ar: { near: 1.4, far: 3.2, low: 0.5, high: 2.2, size: 0.17, bench: 0.7 },
};
const TEMPO = { slow: 90, fast: 185 };                                // BPM at the bottom and at the top
const ARC = (330 / 180) * Math.PI;                                    // the tracks lie on this angle around the user
const LINES = [{ name: 'A', height: 1.13 }, { name: 'B', height: 0.97 }];
const LINE = { distance: 1.35, width: 1.1, tall: 0.14, card: -0.52 }; // card: angle of the place of the track
const POCKET = { places: 4, height: 0.86, distance: 1.25, left: -0.76, step: 0.13 };
const FADER = { height: 0.85, distance: 1.3, reach: 0.22 };           // reach: angle to either side
const EYE = 1.6;
const COME = { angle: 0.9, distance: 0.5 };  // in VR the bench comes along when the user looks or goes further away than this
const HOLD = { screen: 1.4, hand: 0.6 };  // a held track floats this far from the eye (screen) or the hand (VR and AR)
const MOVED = 0.05;    // a press becomes a move after this angle (radians)
const NEAR = 0.06;     // tempo at most 6 % away: shown fully; up to MATCH (mixer.js): a little faded
const LETTER = 0.019;
const COVER = 200;     // pixels of the picture of a track
const FRAME = 16;      // pixels of the coloured frame around it
const BIG = 0.72;      // the upper part of the picture on a track line
const SHOWN = 8;       // seconds of music before and after the playhead on a track line

// A point around the user: `angle` to the right of straight ahead, `distance` from the middle, `height` above the floor
const at = (angle, distance, height) => ({ x: distance * Math.sin(angle), y: height, z: -distance * Math.cos(angle) });
const facing = (angle, distance, height) => ({
  x: -THREE.MathUtils.radToDeg(Math.atan2(EYE - height, distance)), y: -THREE.MathUtils.radToDeg(angle), z: 0,
});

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
    this.pocket = new Array(POCKET.places).fill(null);
    this.held = null;          // the track in the user's hand
    this.sliding = null;       // the pointer that moves the crossfader
    this.scrolling = null;     // the track line that is being scrolled
    this.pointedLine = null;   // number of the line the pointer is on
    this.wheeling = null;      // the track line that is being moved with the mouse wheel
    this.coming = true;        // in VR: is the bench on its way to the user?
    this.open = true;          // is the bench (lines, pocket, buttons) shown?
    this.hovered = null;
    this.note = '';
    this.copies = [];          // the small cards on the lines and in the pocket
    this.view = new THREE.Vector3();
    this.spot = new THREE.Vector3();
    this.drawn = 0;
    this.tracks = data.tracks;
    this.space = SPACES.room;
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
    this.showRoom();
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

  // ---- what is built once ----

  buildCloud() {
    this.tracks.forEach((track) => {
      track.card = this.addCard(this.el, this.space.size, track, { x: 0, y: 0, z: 0 });
      this.makeGrabbable(track.card, track, null);
    });
    this.hoverLabel = this.addLabel(this.el, '', { x: 0, y: 0, z: 0 }, '#ffffff', LETTER, 24);
    this.hoverLabel.setAttribute('visible', false);
    this.arrange();
  },

  // Put the tracks and the scales where they belong in this space
  arrange() {
    const { far, high, size } = this.space;
    this.tracks.forEach((track) => {
      track.position = at((track.brightness - 0.5) * ARC, this.distanceOf(track.energy), this.heightOf(track.bpm));
      track.card.setAttribute('width', size);
      track.card.setAttribute('height', size);
      track.card.object3D.position.set(track.position.x, track.position.y, track.position.z);
    });
    if (this.scales) this.scales.remove();
    this.scales = document.createElement('a-entity');
    this.el.appendChild(this.scales);
    const distance = far + 0.4;
    for (let bpm = 100; bpm <= TEMPO.fast; bpm += 20) {
      this.addRing(distance, this.heightOf(bpm), '#aab0d8', 0.35);
      for (let quarter = 0; quarter < 4; quarter++) {
        this.addLabel(this.scales, `${bpm} BPM`, at((quarter / 4 + 1 / 24) * 2 * Math.PI, distance, this.heightOf(bpm)), '#8f96c0', LETTER * distance * 0.7, 8);
      }
    }
    [0, 0.25, 0.5, 0.75, 1].forEach((energy) => {
      const color = `hsl(${Math.round(220 + energy * 170) % 360}, 80%, 60%)`;
      this.addRing(this.distanceOf(energy), 0.02, color, 0.8);
      for (let sixth = 0; sixth < 6; sixth++) {
        const label = this.addLabel(this.scales, `energy ${energy * 100} %`, at((sixth / 6 + 1 / 24) * 2 * Math.PI, this.distanceOf(energy), 0.04), color, size / 4, 12);
        label.addEventListener('object3dset', () => label.object3D.traverse((part) => { part.renderOrder = -1; }));
      }
    });
    // In AR there are no walls, which carry this scale otherwise (room.js)
    if (this.space === SPACES.ar) {
      for (let side = -5; side <= 5; side++) {
        const word = { '-5': 'dark sound', 0: 'medium sound', 5: 'bright sound' }[side] || 'sound';
        this.addLabel(this.scales, `${word} | ${Math.round((side / 11 + 0.5) * 100)} %`, at((side / 12) * 2 * Math.PI, distance, high + 0.15), '#ffffff', LETTER * distance, 20);
      }
    }
  },

  buildBench() {
    // The rooms
    this.roomSigns = [null, ...this.genres].map((genre, index, all) => {
      const sign = this.addSign((index - (all.length - 1) / 2) * 0.15, 1.45, 1.31, 0.2, () => this.enter(genre));
      return { genre, sign };
    });

    // The track lines: a picture of the music that moves past a playhead, and two buttons
    const button = (angle, height, action) => this.addSign(angle, LINE.distance, height, 0.18, () => { Mixer.wake(); action(); });
    this.panels = LINES.map((place, index) => {
      const canvas = document.createElement('canvas');
      canvas.width = 1024;
      canvas.height = 128;
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(LINE.width, LINE.tall), new THREE.MeshBasicMaterial({ map: texture }));
      const panel = document.createElement('a-entity');
      panel.setObject3D('mesh', plane);
      panel.setAttribute('position', at(0, LINE.distance, place.height));
      panel.setAttribute('rotation', facing(0, LINE.distance, place.height));
      panel.classList.add('clickable');
      panel.addEventListener('mousedown', (event) => this.startScroll(index, event.detail));
      panel.addEventListener('mouseenter', () => { this.pointedLine = index; });
      panel.addEventListener('mouseleave', () => { if (this.pointedLine === index) this.pointedLine = null; });
      this.bench.appendChild(panel);
      this.addPlace(LINE.card, LINE.distance, place.height - 0.03, place.name);
      return {
        canvas, texture,
        play: button(0.51, place.height, () => Mixer.toggle(index)),
        drop: button(0.66, place.height, () => Mixer.drop(index)),
      };
    });

    this.el.sceneEl.canvas.addEventListener('wheel', (event) => this.wheel(event), { passive: false });

    // The crossfader: a rail and a knob
    [['A', -1], ['B', 1]].forEach(([name, side]) => {
      const angle = side * (FADER.reach + 0.06);
      this.addLabel(this.bench, name, at(angle, FADER.distance, FADER.height - 0.02), '#ffffff', 0.04, 2, facing(angle, FADER.distance, FADER.height));
    });
    for (let step = 0; step <= 12; step++) {
      this.addSphere(this.bench, 0.006, at((step / 6 - 1) * FADER.reach, FADER.distance, FADER.height), '#8f96c0');
    }
    this.knob = this.addSphere(this.bench, 0.04, at(0, FADER.distance, FADER.height), '#ffffff');
    this.knob.classList.add('clickable');
    this.knob.addEventListener('mousedown', (event) => {
      Mixer.wake();
      this.sliding = event.detail.cursorEl;
      this.look(false);
      this.sliding.addEventListener('mouseup', () => { this.sliding = null; this.look(true); }, { once: true });
    });

    for (let place = 0; place < POCKET.places; place++) {
      this.addPlace(POCKET.left + place * POCKET.step, POCKET.distance, POCKET.height, '');
    }
    const middle = POCKET.left + 1.5 * POCKET.step;
    this.addLabel(this.bench, 'Pocket', at(middle, POCKET.distance, POCKET.height - 0.12), '#8f96c0', 0.03, 8, facing(middle, POCKET.distance, POCKET.height));
    this.info = this.addSign(0, 1.25, 0.72, 0.72, null);
    const back = this.addSign(0.55, 1.25, 0.84, 0.3, () => document.querySelector('#user').components.walk.backToMiddle());
    this.write(back, 'Back to the middle', '#30365f', '#ffffff');

    // Hide and show the bench: a button that always stays, the space bar, or the A or X button of a VR controller
    this.stay = document.createElement('a-entity');
    this.el.appendChild(this.stay);
    this.openSign = this.addSign(0.42, 1.25, 0.73, 0.22, () => this.openBench(), this.stay);
    window.addEventListener('keydown', (event) => {
      if (event.code !== 'Space') return;
      event.preventDefault();
      if (!event.repeat) this.openBench();
    });
    // Artist and licence of what plays, also to be read in VR
    this.thanks = this.addSign(0, 1.2, 0.45, 1, null, this.stay);

    const user = document.querySelector('#user');
    ['abuttondown', 'xbuttondown'].forEach((name) => user.addEventListener(name, () => this.openBench()));
  },

  addSphere(parent, radius, position, color) {
    const sphere = document.createElement('a-sphere');
    sphere.setAttribute('radius', radius);
    sphere.setAttribute('segments-width', 16);
    sphere.setAttribute('segments-height', 12);
    sphere.setAttribute('color', color);
    sphere.setAttribute('position', position);
    parent.appendChild(sphere);
    return sphere;
  },

  // A track as a record cover in a frame of the colour of its genre. Until the cover is there (or if there is none), the title.
  addCard(parent, size, track, position, rotation) {
    const card = document.createElement('a-plane');
    card.setAttribute('width', size);
    card.setAttribute('height', size);
    card.setAttribute('material', { shader: 'flat', side: 'double' });
    card.setAttribute('position', position);
    if (rotation) card.setAttribute('rotation', rotation);
    card.addEventListener('loaded', () => {
      const mesh = card.getObject3D('mesh');
      if (!mesh) return;  // taken away again before it was ready
      const material = mesh.material;
      material.map = this.pictureOf(track);
      material.needsUpdate = true;
    }, { once: true });
    parent.appendChild(card);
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

  // Turn a card to the user, without tilting it
  turn(card, x, z) {
    card.object3D.rotation.set(0, Math.atan2(this.spot.x - x, this.spot.z - z), 0);
  },

  // A ring on which a track can be put
  addPlace(angle, distance, height, text) {
    const ring = document.createElement('a-ring');
    ring.setAttribute('radius-inner', 0.048);
    ring.setAttribute('radius-outer', 0.06);
    ring.setAttribute('rotation', '-90 0 0');
    ring.setAttribute('position', at(angle, distance, height));
    ring.setAttribute('material', { color: '#aab0d8', shader: 'flat', side: 'double' });
    this.bench.appendChild(ring);
    if (text) this.addLabel(this.bench, text, at(angle - 0.09, distance, height), '#ffffff', 0.05, 2, facing(angle, distance, height));
  },

  addRing(distance, height, color, opacity) {
    const points = [];
    for (let step = 0; step <= 96; step++) {
      const point = at((step / 96) * 2 * Math.PI, distance, height);
      points.push(new THREE.Vector3(point.x, point.y, point.z));
    }
    this.scales.object3D.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color, transparent: true, opacity })));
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

  // A flat sign that looks at the user. With `onClick` it is a button.
  addSign(angle, distance, height, width, onClick, parent = this.bench) {
    const sign = document.createElement('a-entity');
    sign.width = width;
    sign.setAttribute('position', at(angle, distance, height));
    sign.setAttribute('rotation', facing(angle, distance, height));
    if (onClick) {
      sign.classList.add('clickable');
      sign.addEventListener('click', onClick);
    }
    parent.appendChild(sign);
    return sign;
  },

  write(sign, text, plate, ink) {
    const key = text + plate + ink;
    if (sign.shown === key) return;  // nothing new
    sign.shown = key;
    sign.setAttribute('text', { value: text, align: 'center', color: ink, width: sign.width * 0.95, wrapCount: Math.round(sign.width / 0.02) });
    sign.setAttribute('geometry', { primitive: 'plane', width: sign.width, height: 0.05 * text.split('\n').length + 0.03 });
    sign.setAttribute('material', { color: plate, shader: 'flat', opacity: 0.9, transparent: true });
  },

  // ---- what the user does ----

  look(on) {
    document.querySelector('#camera').setAttribute('look-controls', 'enabled', on);  // off: the mouse moves a thing, not the view
  },

  openBench() {
    if (this.held || this.sliding || this.scrolling) return;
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

  // Walls and doors. In AR there are none (index.html hides them); the rooms are changed with the names on the bench.
  showRoom() {
    document.querySelector('#room').components.room.show(this.room, this.genres, (name) => this.color(name), this.space !== SPACES.ar);
  },

  // `home` says where the card is: null = in the cloud, { line: 0 or 1 }, or { pocket: place }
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

  // Put a track that came from `home` to `target`; null = back into the cloud
  put(track, home, target) {
    if (home && target && home.line === target.line && home.pocket === target.pocket) return;
    if (target && target.line !== undefined) {
      const line = Mixer.lines[target.line];
      if (Mixer.isPlaying(line) && Mixer.shareOf(target.line) > 0.2) {
        this.note = `Line ${LINES[target.line].name} is playing. Use the other line or the pocket.`;
        return;
      }
      if (home && home.line !== undefined) Mixer.clear(home.line);
      Mixer.load(target.line, track);
    } else if (target) {
      if (this.pocket[target.pocket]) {
        this.note = 'This place in the pocket is taken.';
        return;
      }
      this.pocket[target.pocket] = track;
      if (home && home.line !== undefined) Mixer.clear(home.line);
    } else if (home && home.line !== undefined) {
      Mixer.clear(home.line);
    }
    if (home && home.pocket !== undefined) this.pocket[home.pocket] = null;
  },

  // What a pointer with a track is over: { line }, { pocket } or null
  targetOf(pointer) {
    const line = this.onBench(pointer, LINE.distance);
    for (let index = 0; index < LINES.length; index++) {
      if (Math.abs(line.height - LINES[index].height) < 0.08 && line.angle > -0.65 && line.angle < 0.43) return { line: index };
    }
    const pocket = this.onBench(pointer, POCKET.distance);
    const place = Math.round((pocket.angle - POCKET.left) / POCKET.step);
    if (Math.abs(pocket.height - POCKET.height) < 0.13 && place >= 0 && place < POCKET.places) return { pocket: place };
    return null;
  },

  // The ray of a pointer, as seen from the bench
  rayOf(pointer) {
    this.bench.object3D.updateWorldMatrix(true, false);
    return pointer.components.raycaster.raycaster.ray.clone().applyMatrix4(this.bench.object3D.matrixWorld.clone().invert());
  },

  // Where a pointer meets the bench. The things on it lie on a round wall with this radius around its middle.
  onBench(pointer, radius) {
    const { origin, direction } = this.rayOf(pointer);
    const a = Math.max(1e-6, direction.x ** 2 + direction.z ** 2);
    const b = origin.x * direction.x + origin.z * direction.z;
    const c = origin.x ** 2 + origin.z ** 2 - radius ** 2;
    const steps = (-b + Math.sqrt(Math.max(0, b * b - a * c))) / a;
    const point = origin.clone().addScaledVector(direction, steps);
    return { angle: Math.atan2(point.x, -point.z), height: point.y };
  },

  // Scrolling a track line. Upper part: pull the music along. Lower part: go to that place of the whole track.
  startScroll(index, { cursorEl, intersection }) {
    Mixer.wake();
    if (this.scrolling || this.wheeling || !Mixer.canStart(index)) return;
    const whole = intersection.uv.y < 1 - BIG;
    this.scrolling = { index, whole, pointer: cursorEl, from: this.alongLine(cursorEl), moved: false };
    this.look(false);
    cursorEl.addEventListener('mouseup', () => {
      this.moveScroll();
      const { moved } = this.scrolling;
      this.scrolling = null;
      this.look(true);
      if (moved) Mixer.letGo(index);
    }, { once: true });
  },

  moveScroll() {
    const scroll = this.scrolling;
    const line = Mixer.lines[scroll.index];
    const along = this.alongLine(scroll.pointer);
    if (!Mixer.canStart(scroll.index)) return;  // the track was taken away
    if (!scroll.moved) {
      if (!scroll.whole && Math.abs(along - scroll.from) < 0.01) return;  // only a press
      scroll.moved = true;
      Mixer.hold(scroll.index);
      scroll.cue = line.cue;
    }
    Mixer.scroll(scroll.index, scroll.whole ? (along + 0.5) * line.buffer.duration : scroll.cue - (along - scroll.from) * 2 * SHOWN);
  },

  // Where a pointer is along the track lines: -0.5 = left end, 0.5 = right end
  alongLine(pointer) {
    const ray = this.rayOf(pointer);
    const steps = (-LINE.distance - ray.origin.z) / Math.min(-0.1, ray.direction.z);
    return (ray.origin.x + ray.direction.x * steps) / LINE.width;
  },

  // The mouse wheel over a line: one notch = one beat. The line plays on when the wheel has been still for a moment.
  wheel(event) {
    const index = this.pointedLine;
    if (index === null || this.scrolling || !Mixer.canStart(index)) return;
    event.preventDefault();
    const line = Mixer.lines[index];
    if (!this.wheeling) {
      Mixer.hold(index);
      this.wheeling = { index };
    }
    if (this.wheeling.index !== index) return;  // the other line has not been let go yet
    Mixer.scroll(index, line.cue + ((event.deltaY / 100) * 60) / line.beats.bpm);
    clearTimeout(this.wheeling.timer);
    this.wheeling.timer = setTimeout(() => { this.wheeling = null; Mixer.letGo(index); }, 250);
  },

  // ---- every frame ----

  tick(time) {
    if (!this.panels) return;
    const camera = this.el.sceneEl.camera;
    camera.getWorldPosition(this.spot);
    // Hidden = invisible and so far below the floor that no pointer reaches it. A track in the hand brings the bench
    // back for that time, so that it can be put down.
    const shown = this.open || (this.held !== null && this.held.moved);
    this.bench.object3D.visible = shown;
    this.follow(camera);
    this.bench.object3D.position.copy(this.stay.object3D.position);
    this.bench.object3D.rotation.y = this.stay.object3D.rotation.y;
    if (!shown) this.bench.object3D.position.y = -100;
    const room = document.querySelector('#room').components.room;
    const door = room && room.backDoor && room.doorAt(this.spot);
    if (door && !this.held) this.enter(door.target);

    this.tracks.forEach((track) => this.turn(track.card, track.position.x, track.position.z));
    const held = this.held;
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
    if (this.sliding) {
      // The knob follows the pointer
      Mixer.setFader((this.onBench(this.sliding, FADER.distance).angle / FADER.reach + 1) / 2);
    }
    if (this.scrolling) this.moveScroll();
    const spot = at((Mixer.fader * 2 - 1) * FADER.reach, FADER.distance, FADER.height);
    this.knob.object3D.position.set(spot.x, spot.y, spot.z);

    // The cards of the playing tracks beat with the music
    Mixer.lines.forEach((line, index) => {
      if (!Mixer.isPlaying(line)) return;
      const beats = ((Mixer.position(line) - line.beats.start) * line.beats.bpm) / 60;
      const size = 1.2 + 0.4 * Math.exp(-4 * (beats - Math.floor(beats)));
      line.track.card.object3D.scale.setScalar(size);
      const copy = this.copies.find((one) => one.home.line === index);
      if (copy) copy.card.object3D.scale.setScalar(0.85 + (size - 1.2) * 0.4);
    });

    if (time - this.drawn > 50) {
      this.drawn = time;
      this.panels.forEach((panel, index) => this.drawLine(panel, Mixer.lines[index]));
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
    const busy = this.held || this.sliding || this.scrolling;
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

  // The picture of a track line. Upper part: the music around the playhead. Lower part: the whole track.
  drawLine(panel, line) {
    const key = [line.state, line.track && line.track.id, line.cue, Mixer.fader].join();
    if (line.state !== 'playing' && panel.drawnFor === key) return;  // nothing moves
    panel.drawnFor = key;
    const pen = panel.canvas.getContext('2d');
    const { width, height } = panel.canvas;
    const big = Math.round(height * BIG);
    pen.fillStyle = '#05060c';
    pen.fillRect(0, 0, width, height);
    const words = { empty: 'Put a track here', loading: 'Loading and looking for the beats ...', failed: 'This track cannot be loaded' }[line.state];
    if (words) {
      pen.fillStyle = '#aab0d8';
      pen.font = '36px sans-serif';
      pen.fillText(words, 30, 76);
    } else {
      const { beats, track } = line;
      const position = line.state === 'playing' ? Math.max(0, Mixer.position(line)) : line.cue;
      const pixels = width / (2 * SHOWN);  // per second
      const xOf = (seconds) => width / 2 + (seconds - position) * pixels;
      // Bars (bright) and beats (dark)
      const beat = 60 / beats.bpm;
      for (let k = Math.max(0, Math.ceil((position - SHOWN - beats.start) / beat)); beats.start + k * beat < position + SHOWN; k++) {
        pen.fillStyle = k % 4 === 0 ? '#666d99' : '#262b45';
        pen.fillRect(xOf(beats.start + k * beat), 0, 2, big);
      }
      pen.fillStyle = this.color(track.genre);
      for (let x = 0; x < width; x += 4) {
        const frame = Math.floor((position + (x - width / 2) / pixels) * FRAMES);
        const tall = Math.min(1, (beats.level[frame] || 0) / beats.top) * big * 0.9;
        pen.fillRect(x, (big - tall) / 2, 3, tall);
      }
      // The whole track
      const total = line.buffer.duration;
      for (let x = 0; x < width; x += 2) {
        const frame = Math.floor((x / width) * total * FRAMES);
        let most = 0;
        for (let i = 0; i < 100; i += 10) most = Math.max(most, beats.level[frame + i] || 0);
        const tall = Math.min(1, most / beats.top) * (height - big - 4);
        pen.fillRect(x, height - tall, 2, tall);
      }
      // Drops: orange
      pen.fillStyle = '#ffa030';
      beats.drops.forEach((drop) => {
        pen.fillRect(xOf(drop) - 3, 0, 6, big);
        pen.fillRect((drop / total) * width - 2, big, 4, height - big);
      });
      pen.fillStyle = '#ffffff';
      pen.fillRect(width / 2 - 2, 0, 4, big);
      pen.fillRect((position / total) * width - 2, big, 4, height - big);
      const next = beats.drops.find((drop) => drop > position);
      const bars = next === undefined ? '' : `, drop in ${Math.ceil((next - position) / beat / 4 - 0.01)} bars`;
      const text = `${track.title} - ${beats.bpm.toFixed(1)} BPM${bars}${Mixer.matches(line) ? '' : ' - TEMPO TOO FAR'}${Mixer.shareOf(Mixer.lines.indexOf(line)) < 0.05 ? ' - NOT HEARD: MOVE THE KNOB' : ''}${beats.sure < UNSURE ? ' - BEAT UNSURE' : ''}`;
      pen.font = '24px sans-serif';
      pen.fillStyle = '#000000b0';
      pen.fillRect(0, 0, pen.measureText(text).width + 16, 30);
      pen.fillStyle = Mixer.matches(line) ? '#ffffff' : '#ff7a6a';
      pen.fillText(text, 8, 23);
    }
    panel.texture.needsUpdate = true;
  },

  // ---- after every change ----

  refresh() {
    if (!this.panels) return;
    this.panels.forEach((panel) => { panel.drawnFor = null; });  // draw both lines again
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
      track.card.object3D.position.set(track.position.x, track.position.y, track.position.z);
      track.card.object3D.scale.setScalar(1);
    });

    // The cards on the lines and in the pocket; while one of them is in the hand, they stay as they are
    if (!this.held || !this.held.home) {
      this.copies.forEach((copy) => copy.card.remove());
      this.copies = [];
      const add = (track, home, angle, distance, height) => {
        const card = this.addCard(this.bench, 0.13, track, at(angle, distance, height), facing(angle, distance, height));
        this.makeGrabbable(card, track, home);
        this.copies.push({ card, home });
        if (home.pocket !== undefined) this.addLabel(card, track.title, { x: 0, y: -0.1, z: 0.01 }, '#ffffff', 0.011, 12, { x: 0, y: 0, z: 0 });
      };
      Mixer.lines.forEach((line, index) => {
        if (line.track) add(line.track, { line: index }, LINE.card, LINE.distance, LINES[index].height);
      });
      this.pocket.forEach((track, place) => {
        if (track) add(track, { pocket: place }, POCKET.left + place * POCKET.step, POCKET.distance, POCKET.height);
      });
    }

    this.panels.forEach((panel, index) => {
      const can = Mixer.canStart(index);
      const plate = can ? '#3b46a0' : '#20243c';
      const ink = can ? '#ffffff' : '#6a7098';
      this.write(panel.play, Mixer.isPlaying(Mixer.lines[index]) ? 'Stop' : 'Play', plate, ink);
      this.write(panel.drop, 'Drop', can ? '#b8641a' : '#20243c', ink);
    });
    this.write(this.openSign, this.open ? 'Hide panel' : 'Show panel', '#30365f', '#ffffff');
    this.roomSigns.forEach(({ genre, sign }) => {
      const plate = genre === this.room ? '#ffffff' : genre ? this.color(genre) : '#8f96c0';
      this.write(sign, genre || 'Hall', plate, '#0b0d17');
    });
    this.showInfo();
  },

  showInfo() {
    const lines = [];
    const track = this.hovered;
    if (track) {
      lines.push(`${track.title} - ${track.artist}`.slice(0, 38));
      lines.push(`${track.genre} | ${track.bpm} BPM | energy ${Math.round(track.energy * 100)} %`);
    } else {
      lines.push(this.room ? `${this.room} room` : 'Hall: all genres');
    }
    const mix = Mixer.tempo ? `Mix: ${Math.round(Mixer.tempo)} BPM` : 'Nothing plays';
    lines.push(mix);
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
