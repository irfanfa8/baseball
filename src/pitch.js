import * as THREE from 'three';
import { ZONE } from './constants.js';

// break = (x, y) offset in meters the ball "aims" at before breaking into the target.
// Positive y = the pitch looks higher before dropping. Negative x = breaks toward +X (away from a righty).
export const PITCH_TYPES = {
  fastball: { name: '4-Seam Fastball', short: 'Fastball', kmh: 151, brk: [0.0, 0.22], spin: 40, color: '#ff5a3c', breaking: false },
  sinker: { name: 'Sinker', short: 'Sinker', kmh: 146, brk: [0.32, 0.55], spin: 36, color: '#ff9f43', breaking: false },
  cutter: { name: 'Cutter', short: 'Cutter', kmh: 141, brk: [-0.22, 0.35], spin: 38, color: '#feca57', breaking: false },
  slider: { name: 'Slider', short: 'Slider', kmh: 134, brk: [-0.55, 0.5], spin: 45, color: '#48dbfb', breaking: true },
  curveball: { name: 'Curveball', short: 'Curveball', kmh: 124, brk: [-0.28, 1.05], spin: 50, color: '#a29bfe', breaking: true },
  changeup: { name: 'Changeup', short: 'Changeup', kmh: 130, brk: [0.25, 0.7], spin: 25, color: '#1dd1a1', breaking: true },
};

export const REPERTOIRES = [
  ['fastball', 'changeup', 'curveball'],
  ['fastball', 'slider', 'changeup'],
  ['sinker', 'slider', 'curveball', 'changeup'],
  ['fastball', 'cutter', 'slider', 'curveball', 'changeup'],
  ['fastball', 'sinker', 'cutter', 'slider', 'curveball', 'changeup'],
];

const rand = (a, b) => a + Math.random() * (b - a);

export function choosePitch({ repertoire, balls, strikes, derby }) {
  // pitch type: fastballs more often when behind in the count
  let type;
  if (derby) type = Math.random() < 0.75 ? 'fastball' : repertoire[(Math.random() * repertoire.length) | 0];
  else if (balls >= 3 && Math.random() < 0.65) type = repertoire[0];
  else if (strikes === 2 && Math.random() < 0.55) type = repertoire[1 + ((Math.random() * (repertoire.length - 1)) | 0)];
  else type = repertoire[(Math.random() * repertoire.length) | 0];

  let strikeChance = 0.55;
  if (balls === 3) strikeChance = 0.82;
  else if (strikes === 2 && balls < 2) strikeChance = 0.38;
  if (derby) strikeChance = 0.92;

  let x, y;
  if (Math.random() < strikeChance) {
    x = rand(-ZONE.halfWidth + 0.03, ZONE.halfWidth - 0.03);
    y = rand(ZONE.bottom + 0.04, ZONE.top - 0.04);
    if (derby) {
      x *= 0.7;
      y = rand(0.62, 0.98);
    }
  } else {
    // just off the plate
    const side = (Math.random() * 4) | 0;
    if (side === 0) { x = rand(-0.42, -0.27); y = rand(0.4, 1.15); }
    else if (side === 1) { x = rand(0.27, 0.42); y = rand(0.4, 1.15); }
    else if (side === 2) { x = rand(-0.3, 0.3); y = rand(0.2, 0.4); }
    else { x = rand(-0.3, 0.3); y = rand(1.15, 1.32); }
  }
  return { type, target: new THREE.Vector3(x, y, 0) };
}

export function isStrike(p) {
  const r = 0.037;
  return Math.abs(p.x) <= ZONE.halfWidth + r && p.y >= ZONE.bottom - r && p.y <= ZONE.top + r;
}

export class PitchFlight {
  constructor(type, release, target, flightFactor, speedBoost = 1) {
    this.info = PITCH_TYPES[type];
    this.type = type;
    this.release = release.clone();
    this.target = target.clone();
    const kmh = this.info.kmh * (0.97 + Math.random() * 0.05) * speedBoost;
    this.kmh = Math.round(kmh);
    const dist = release.distanceTo(target);
    this.dist = dist;
    this.flightFactor = flightFactor;
    this.duration = (dist / (kmh / 3.6)) * flightFactor;
    this.brk = new THREE.Vector3(this.info.brk[0], this.info.brk[1], 0);
    this.t = 0;
    this.endVel = new THREE.Vector3().subVectors(this.target, this.brk).sub(this.release);
  }

  // use an exact speed (multiplayer: both players must see the same pitch)
  setKmh(kmh) {
    this.kmh = Math.round(kmh);
    this.duration = (this.dist / (kmh / 3.6)) * this.flightFactor;
  }

  // s = normalized time (0 = release, 1 = crossing the plate)
  positionAt(s, out = new THREE.Vector3()) {
    if (s <= 1) {
      out.copy(this.release).lerp(_tmp.copy(this.target).add(this.brk), s);
      out.addScaledVector(this.brk, -s * s);
      return out;
    }
    return out.copy(this.target).addScaledVector(this.endVel, s - 1);
  }
}
const _tmp = new THREE.Vector3();
