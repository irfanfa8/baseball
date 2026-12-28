import * as THREE from 'three';

// World units are meters. Home plate is the origin, the pitcher's mound is toward -Z.
// +X is the first-base side, -X the third-base side.
export const MOUND_Z = -18.44;
export const MOUND_HEIGHT = 0.25;
export const BASE_DIST = 27.43;
const b = BASE_DIST / Math.SQRT2;
export const BASES = {
  home: new THREE.Vector3(0, 0, 0),
  first: new THREE.Vector3(b, 0, -b),
  second: new THREE.Vector3(0, 0, -2 * b),
  third: new THREE.Vector3(-b, 0, -b),
};

export const BALL_RADIUS = 0.0366;
export const GRAVITY = 9.81;
export const FENCE_HEIGHT = 3.0;
export const FOUL_ANGLE = Math.PI / 4;

// Strike zone on the plate plane (z = 0)
export const ZONE = { halfWidth: 0.215, bottom: 0.48, top: 1.07 };
// Limits for the batting circle (PCI)
export const AIM_LIMITS = { minX: -0.55, maxX: 0.55, minY: 0.25, maxY: 1.4 };

// Spray angle: 0 = straight to center field, positive toward right field (+X)
export function sprayAngleOf(x, z) {
  return Math.atan2(x, -z);
}

// Outfield wall distance from home plate for a given spray angle
export function fenceR(theta) {
  const t = THREE.MathUtils.clamp(theta, -FOUL_ANGLE, FOUL_ANGLE);
  return 100 + 22 * Math.cos(2 * t);
}

// pitcher mode: meterSpeed = needle sweeps per second, green = green zone width (fraction of the bar),
// cpuSkill scales the CPU batter's swing decisions, contact and power
export const DIFFICULTY = {
  rookie: { label: 'Rookie', flightFactor: 2.0, pciR: 0.17, window: 0.12, showTarget: true, meterSpeed: 0.75, green: 0.16, cpuSkill: 0.85 },
  pro: { label: 'Pro', flightFactor: 1.6, pciR: 0.14, window: 0.1, showTarget: false, meterSpeed: 1.0, green: 0.11, cpuSkill: 1.0 },
  allstar: { label: 'All-Star', flightFactor: 1.3, pciR: 0.12, window: 0.085, showTarget: false, meterSpeed: 1.3, green: 0.075, cpuSkill: 1.12 },
};

// Time between pressing swing and the bat reaching the hitting zone
export const CONTACT_DELAY = 0.14;
