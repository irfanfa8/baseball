import * as THREE from 'three';
import { AIM_LIMITS } from './constants.js';

/**
 * Aim + swing input.
 * - Mouse: the batting circle follows the cursor (projected onto the plate plane). Click / Space swings.
 * - Touch: drag anywhere moves the circle relatively; a quick tap or the SWING button swings.
 * - Keyboard: WASD / arrows move the circle.
 */
export class Input {
  constructor(canvas, camera, { onSwing }) {
    this.canvas = canvas;
    this.camera = camera;
    this.onSwing = onSwing;
    this.aim = new THREE.Vector2(0, 0.78);
    this.enabled = false;
    this.keys = new Set();
    this.touch = null;
    this.ray = new THREE.Raycaster();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    this.usingTouch = false;

    canvas.addEventListener('pointerdown', (e) => this.down(e));
    window.addEventListener('pointermove', (e) => this.move(e));
    window.addEventListener('pointerup', (e) => this.up(e));
    window.addEventListener('pointercancel', (e) => this.up(e));
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
        if (!e.repeat && this.enabled) this.onSwing();
      }
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  clamp() {
    this.aim.x = THREE.MathUtils.clamp(this.aim.x, AIM_LIMITS.minX, AIM_LIMITS.maxX);
    this.aim.y = THREE.MathUtils.clamp(this.aim.y, AIM_LIMITS.minY, AIM_LIMITS.maxY);
  }

  projectMouse(e) {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    if (this.ray.ray.intersectPlane(this.plane, hit)) {
      this.aim.set(hit.x, hit.y);
      this.clamp();
    }
  }

  // meters per screen pixel at the plate plane
  metersPerPixel() {
    const dist = Math.abs(this.camera.position.z); // distance to the plate plane (z = 0)
    const h = 2 * dist * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    return h / this.canvas.clientHeight;
  }

  down(e) {
    if (e.pointerType === 'mouse') {
      this.usingTouch = false;
      if (e.button === 0 && this.enabled) {
        this.projectMouse(e);
        this.onSwing();
      }
      return;
    }
    this.usingTouch = true;
    document.body.classList.add('touch');
    if (!this.touch) this.touch = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now() };
  }

  move(e) {
    if (e.pointerType === 'mouse') {
      if (this.enabled && !this.usingTouch) this.projectMouse(e);
      return;
    }
    if (!this.touch || e.pointerId !== this.touch.id) return;
    const mpp = this.metersPerPixel() * 1.35;
    this.aim.x += (e.clientX - this.touch.x) * mpp;
    this.aim.y -= (e.clientY - this.touch.y) * mpp;
    this.clamp();
    this.touch.x = e.clientX;
    this.touch.y = e.clientY;
  }

  up(e) {
    if (!this.touch || e.pointerId !== this.touch.id) return;
    const moved = Math.hypot(e.clientX - this.touch.sx, e.clientY - this.touch.sy);
    const dt = performance.now() - this.touch.t;
    this.touch = null;
    if (e.type === 'pointerup' && moved < 14 && dt < 260 && this.enabled) this.onSwing();
  }

  update(dt) {
    const k = this.keys;
    const s = 1.1 * dt;
    if (k.has('ArrowLeft') || k.has('KeyA')) this.aim.x -= s;
    if (k.has('ArrowRight') || k.has('KeyD')) this.aim.x += s;
    if (k.has('ArrowUp') || k.has('KeyW')) this.aim.y += s;
    if (k.has('ArrowDown') || k.has('KeyS')) this.aim.y -= s;
    this.clamp();
  }
}
