// Walking through the cloud (A-Frame). Sits on the entity that carries the camera and the controllers.
//   Desktop: W A S D or the arrow keys.   VR: the thumbstick of either controller, or real steps.
// "Forward" is where the user looks, but the user always stays on the floor and inside a circle around the middle.

const WALK = { speed: 1.8, limit: 11.3, rest: 0.15 };  // metres per second; metres; a thumbstick moved less than this counts as still
const KEYS = {  // key -> [to the right, forward]
  KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1],
  KeyD: [1, 0], ArrowRight: [1, 0], KeyA: [-1, 0], ArrowLeft: [-1, 0],
};

AFRAME.registerComponent('walk', {
  init() {
    this.pressed = new Set();
    this.sticks = new Map();  // controller -> [to the right, forward]
    this.view = new AFRAME.THREE.Vector3();
    this.spot = new AFRAME.THREE.Vector3();
    window.addEventListener('keydown', (event) => {
      if (!KEYS[event.code] || event.ctrlKey || event.altKey || event.metaKey) return;
      event.preventDefault();  // the arrow keys must not scroll the page
      this.pressed.add(event.code);
    });
    window.addEventListener('keyup', (event) => this.pressed.delete(event.code));
    window.addEventListener('blur', () => this.pressed.clear());  // a key let go in another window is not reported here
    this.el.addEventListener('thumbstickmoved', (event) => this.sticks.set(event.target, [event.detail.x, -event.detail.y]));
    this.el.addEventListener('controllerdisconnected', (event) => this.sticks.delete(event.target));
  },

  tick(time, milliseconds) {
    let right = 0;
    let forward = 0;
    this.pressed.forEach((key) => { right += KEYS[key][0]; forward += KEYS[key][1]; });
    this.sticks.forEach(([x, y]) => {
      if (Math.hypot(x, y) > WALK.rest) { right += x; forward += y; }
    });
    const push = Math.hypot(right, forward);
    if (push === 0) return;

    const camera = this.el.sceneEl.camera;
    const step = (WALK.speed * Math.min(milliseconds, 100)) / 1000 / Math.max(1, push);  // diagonal is not faster
    camera.getWorldDirection(this.view);
    const angle = Math.atan2(this.view.x, -this.view.z);  // 0 = straight ahead, to the right is positive
    const position = this.el.object3D.position;
    position.x += (right * Math.cos(angle) + forward * Math.sin(angle)) * step;
    position.z += (right * Math.sin(angle) - forward * Math.cos(angle)) * step;

    // Not further out than the limit
    this.el.object3D.updateMatrixWorld(true);
    camera.getWorldPosition(this.spot);
    const out = Math.hypot(this.spot.x, this.spot.z);
    if (out > WALK.limit) {
      position.x -= this.spot.x * (1 - WALK.limit / out);
      position.z -= this.spot.z * (1 - WALK.limit / out);
    }
  },

  // Put the user back into the middle, also after real steps in VR
  backToMiddle() {
    this.el.sceneEl.camera.getWorldPosition(this.spot);
    this.el.object3D.position.x -= this.spot.x;
    this.el.object3D.position.z -= this.spot.z;
  },
});
