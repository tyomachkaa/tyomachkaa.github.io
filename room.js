// The room around the cloud (A-Frame). It has 12 walls. Eleven of them carry the scale of brightness, from dark (behind, on the left) to bright (behind, on the right).
// Every genre has its room. All rooms share these walls: going through a door changes the colour of the walls, the doors
// and the tracks that are shown (live.js). The hall has a door to every genre; a genre room has one door back.
// Floor, walls and windows are painted by the program on small canvases; there are no image files.

const ROOM = { radius: 12, height: 5.2, back: 6 };  // metres from the middle to a wall; metres; number of the wall with the door back
const PAINT = { wall: '#454d6e', wood: '#4a3328', trim: '#20263c', ceiling: '#2a2f45', sign: '#d5d9f0', lamp: '#ffe2b0' };

AFRAME.registerComponent('room', {
  init() {
    const width = 2 * ROOM.radius * Math.tan(Math.PI / 12);  // of one wall
    const corner = ROOM.radius / Math.cos(Math.PI / 12);     // from the middle to a corner

    // Floor and ceiling: discs with 12 corners that meet the walls
    const disc = { 'segments': 12, 'radius': corner, 'theta-start': 15 };
    const floor = this.add('a-circle', { ...disc, rotation: '-90 0 0', material: { color: '#ffffff', roughness: 0.9 } });
    this.paper(floor, this.planks(), 12);
    this.add('a-circle', { ...disc, rotation: '90 0 0', position: { x: 0, y: ROOM.height, z: 0 }, material: { color: PAINT.ceiling, roughness: 1 } });

    this.walls = [];
    this.scale = [];      // the texts of the scale of brightness
    this.hallDoors = [];  // one for every genre
    this.backDoor = null;
    const night = this.night();
    for (let place = 0; place < 12; place++) {
      const angle = (place / 12) * 2 * Math.PI;
      const wall = this.add('a-entity', {
        position: at(angle, ROOM.radius, 0),
        rotation: { x: 0, y: -THREE.MathUtils.radToDeg(angle), z: 0 },
      });
      // In a wall, x goes to the right, y goes up and z comes into the room
      this.walls.push(this.add('a-plane', { width, height: ROOM.height, position: { x: 0, y: ROOM.height / 2, z: 0 }, material: { color: PAINT.wall, roughness: 1 } }, wall));
      this.box(wall, width, 0.2, 0.06, 0, 0.1, PAINT.trim);                   // skirting board
      this.box(wall, width, 0.12, 0.06, 0, ROOM.height - 0.06, PAINT.trim);   // the same below the ceiling
      this.box(wall, 0.35, ROOM.height, 0.35, width / 2, ROOM.height / 2, PAINT.trim);  // column in the corner

      const side = place > 6 ? place - 12 : place;  // -3 to 3 = the seven walls in front, from left to right
      if (Math.abs(side) <= 3) {
        this.hallDoors[side + 3] = this.addDoor(wall, angle);
      } else if (place === ROOM.back) {
        this.backDoor = this.addDoor(wall, angle);
      } else if (place % 2 === 1) {
        this.box(wall, 3.2, 2.0, 0.06, 0, 1.8, PAINT.trim);                   // window frame
        const view = this.add('a-plane', { width: 3, height: 1.8, position: { x: 0, y: 1.8, z: 0.04 }, material: { color: '#ffffff', shader: 'flat' } }, wall);
        this.paper(view, night, 1);
        this.box(wall, 0.06, 1.8, 0.1, 0, 1.8, PAINT.trim);                   // bar in the middle
      }

      // Eleven walls lie in the angle of the tracks (ARC in live.js): numbers -5 to 5, the middle one is straight ahead.
      // On the wall behind, the bright end (left) and the dark end (right) meet.
      const word = { '-5': 'dark sound', 0: 'medium sound', 5: 'bright sound' }[side] || 'sound';
      const scale = place === ROOM.back ? '< bright  |  dark >' : `${word} | ${Math.round((side / 11 + 0.5) * 100)} %`;
      this.scale.push(this.add('a-text', {
        value: scale,
        align: 'center', color: PAINT.sign, width: 4.6, 'wrap-count': 20, position: { x: 0, y: 3.35, z: 0.08 },
      }, wall));
    }

    // A round lamp under the ceiling (the light itself is in index.html, because it is also needed in AR)
    this.add('a-torus', { radius: 3, 'radius-tubular': 0.05, rotation: '90 0 0', position: { x: 0, y: ROOM.height - 0.4, z: 0 }, material: { color: PAINT.lamp, shader: 'flat' } });
  },

  // A door with a sign above it. show() gives it its name and colour.
  addDoor(wall, angle) {
    const group = this.add('a-entity', {}, wall);
    this.box(group, 1.5, 2.5, 0.08, 0, 1.25, PAINT.trim);
    const leaf = this.add('a-box', { width: 1.3, height: 2.35, depth: 0.12, position: { x: 0, y: 1.2, z: 0 }, material: { color: PAINT.wood, roughness: 1 } }, group);
    const sign = this.add('a-text', { value: '', align: 'center', color: PAINT.sign, width: 3.4, 'wrap-count': 16, position: { x: 0, y: 2.75, z: 0.1 } }, group);
    const door = { group, leaf, sign, spot: at(angle, ROOM.radius, 0), target: null, open: false };
    leaf.addEventListener('click', () => { if (door.open) this.el.emit('enter', { target: door.target }); });
    return door;
  },

  setDoor(door, open, target, name, color) {
    Object.assign(door, { open, target });
    door.group.setAttribute('visible', open);
    door.leaf.classList.toggle('clickable', open);
    door.leaf.setAttribute('material', { color, roughness: 1 });
    door.sign.setAttribute('value', name);
  },

  // Show the hall (genre = null) or the room of a genre. `doors` = false: there are none to go through.
  show(genre, genres, colorOf, doors) {
    this.hallDoors.forEach((door, index) => {
      const name = genres[index];
      const open = doors && genre === null && name !== undefined;
      this.setDoor(door, open, name, name || '', name ? colorOf(name) : PAINT.wood);
    });
    this.setDoor(this.backDoor, doors && genre !== null, null, 'Back to the hall', PAINT.wood);
    const paint = new THREE.Color(PAINT.wall);
    if (genre) paint.lerp(new THREE.Color(colorOf(genre)), 0.12);
    this.walls.forEach((wall) => wall.setAttribute('material', { color: `#${paint.getHexString()}`, roughness: 1 }));
  },

  // The scale of brightness on the walls; the intro (live.js) shows it from its third step on
  showScale(on) {
    this.scale.forEach((text) => text.setAttribute('visible', on));
  },

  // The open door the user stands in front of, or undefined
  doorAt(spot) {
    return [...this.hallDoors, this.backDoor].find((door) => door.open && Math.hypot(spot.x - door.spot.x, spot.z - door.spot.z) < 1.4);
  },

  // A new element in `parent` (without `parent`: in the room)
  add(tag, attributes, parent) {
    const element = document.createElement(tag);
    Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
    (parent || this.el).appendChild(element);
    return element;
  },

  // Put a painted canvas on an element, `times` next to each other. Done with THREE directly, because A-Frame 1.8
  // keeps only one texture for all canvases.
  paper(element, canvas, times) {
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(times, times);
    element.addEventListener('loaded', () => {
      const material = element.getObject3D('mesh').material;
      material.map = texture;
      material.needsUpdate = true;
    });
  },

  box(wall, width, height, depth, x, y, color) {
    this.add('a-box', { width, height, depth, position: { x, y, z: 0 }, material: { color, roughness: 1 } }, wall);
  },

  // Wooden floor: four planks, each with a joint at another place
  planks() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const pen = canvas.getContext('2d');
    ['#4a3328', '#533a2d', '#453025', '#4e372b'].forEach((color, row) => {
      pen.fillStyle = color;
      pen.fillRect(0, row * 64, 256, 64);
      pen.fillStyle = '#2c1e17';
      pen.fillRect(0, row * 64, 256, 2);
      pen.fillRect((row * 100) % 256, row * 64, 2, 64);
    });
    return canvas;
  },

  // The view out of a window: the sky after sunset with stars
  night() {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const pen = canvas.getContext('2d');
    const sky = pen.createLinearGradient(0, 0, 0, 128);
    sky.addColorStop(0, '#070a1c');
    sky.addColorStop(1, '#2a2350');
    pen.fillStyle = sky;
    pen.fillRect(0, 0, 256, 128);
    pen.fillStyle = '#aab4e8';
    for (let star = 0; star < 40; star++) pen.fillRect((star * 97) % 256, (star * 53) % 90, 1, 1);
    return canvas;
  },
});
