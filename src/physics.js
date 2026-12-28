import * as THREE from 'three';
import { GRAVITY, BALL_RADIUS, FENCE_HEIGHT, FOUL_ANGLE, BASE_DIST, fenceR, sprayAngleOf, BASES } from './constants.js';

const DRAG = 0.005;
const LIFT = 0.0009;
export const SIM_DT = 1 / 120;

/**
 * Pre-simulates a batted ball. Returns sampled positions plus key events
 * (first bounce, fence hit, home run, foul) so the play can be resolved up front
 * and then replayed visually.
 */
export function simulateBattedBall(start, vel) {
  const p = start.clone();
  const v = vel.clone();
  const samples = [];
  let t = 0;
  let landing = null; // first bounce
  let hr = null;
  let fenceHit = false;
  let foul = false;
  let fairDecided = false;
  let maxH = p.y;
  let rolling = false;
  let outOfPlay = false;
  samples.push({ t, p: p.clone(), air: true });

  while (t < 14) {
    const speed = v.length();
    const hs = Math.hypot(v.x, v.z);
    if (!rolling) {
      v.x += -DRAG * speed * v.x * SIM_DT;
      v.z += -DRAG * speed * v.z * SIM_DT;
      v.y += (-GRAVITY - DRAG * speed * v.y + LIFT * speed * hs * (landing ? 0.2 : 1)) * SIM_DT;
    } else {
      // rolling friction
      const dec = 4.2 * SIM_DT;
      if (hs <= dec) {
        v.x = v.z = 0;
      } else {
        v.x -= (v.x / hs) * dec;
        v.z -= (v.z / hs) * dec;
      }
    }
    p.addScaledVector(v, SIM_DT);
    t += SIM_DT;
    maxH = Math.max(maxH, p.y);

    const r = Math.hypot(p.x, p.z);
    const th = sprayAngleOf(p.x, p.z);
    const fair = Math.abs(th) <= FOUL_ANGLE && p.z < 0.5;

    // foul ball into the stands or behind the plate
    if (!hr && !fairDecided && (p.z > 2 || (!fair && r > 30))) {
      foul = true;
      outOfPlay = true;
    }

    // outfield wall
    if (Math.abs(th) <= FOUL_ANGLE + 0.02 && r >= fenceR(th)) {
      if (!hr && !landing && p.y > FENCE_HEIGHT && Math.abs(th) <= FOUL_ANGLE) {
        hr = { t, p: p.clone() };
      } else if (!hr) {
        // bounce back off the wall
        fenceHit = true;
        const n = new THREE.Vector3(p.x, 0, p.z).normalize();
        const vn = v.dot(n);
        if (vn > 0) v.addScaledVector(n, -1.4 * vn);
        v.x *= 0.6;
        v.z *= 0.6;
        const rr = fenceR(th) - 0.05;
        p.x = n.x * rr;
        p.z = n.z * rr;
      }
    }
    if (hr && (t - hr.t > 1.6 || p.y < FENCE_HEIGHT)) {
      samples.push({ t, p: p.clone(), air: true });
      break;
    }

    // ground
    if (p.y <= BALL_RADIUS) {
      p.y = BALL_RADIUS;
      if (!landing) {
        landing = { t, p: p.clone(), index: samples.length };
        if (!fair && r > 0.3) {
          foul = true;
          outOfPlay = true;
        } else if (r > BASE_DIST) fairDecided = true;
      }
      if (!rolling) {
        if (v.y < -1.6) {
          v.y = -v.y * 0.42;
          v.x *= 0.74;
          v.z *= 0.74;
        } else {
          v.y = 0;
          rolling = true;
        }
      }
    }
    if (landing && !fairDecided && !foul) {
      // grounder: fair/foul decided when passing the bases
      if (r > BASE_DIST) fairDecided = true;
      else if (!fair && r > 1.0) {
        foul = true;
        outOfPlay = true;
      }
    }

    samples.push({ t, p: p.clone(), air: !landing && !fenceHit });
    if (outOfPlay) break;
    if (rolling && v.lengthSq() < 0.01) break;
  }
  if (landing && !foul) fairDecided = true;

  const end = samples[samples.length - 1].p;
  const distance = hr ? projectedDistance(start, vel) : landing ? Math.hypot(landing.p.x, landing.p.z) : Math.hypot(end.x, end.z);
  return { samples, landing, hr, fenceHit, foul, maxH, distance, duration: samples[samples.length - 1].t };
}

/**
 * Determine which fielder gets to the ball first.
 * Returns { fielder, index, t, inAir } or null.
 */
export function findFieldingPlay(sim, fielders) {
  const { samples } = sim;
  let best = null;
  const lastIndex = sim.hr ? samples.findIndex((s) => s.t >= sim.hr.t) : samples.length - 1;
  for (const f of fielders) {
    const reaction = 0.55;
    const reach = ['LF', 'CF', 'RF'].includes(f.name) ? 1.3 : 1.1;
    for (let i = 4; i <= lastIndex; i += 2) {
      const s = samples[i];
      if (s.p.y > 2.5) continue;
      if (best && s.t >= best.t) break;
      const d = Math.hypot(s.p.x - f.home.x, s.p.z - f.home.z) - reach;
      const can = f.speed * 0.85 * Math.max(0, s.t - reaction);
      if (d <= can) {
        best = { fielder: f, index: i, t: s.t, inAir: s.air, point: s.p.clone() };
        break;
      }
    }
  }
  if (!best && !sim.hr) {
    // nobody intercepted: nearest fielder runs to where the ball stopped
    const end = samples[samples.length - 1];
    let nd = Infinity;
    for (const f of fielders) {
      const d = Math.hypot(end.p.x - f.home.x, end.p.z - f.home.z);
      if (d < nd) {
        nd = d;
        best = { fielder: f, index: samples.length - 1, t: Math.max(end.t, 0.3 + d / f.speed), inAir: false, point: end.p.clone() };
      }
    }
  }
  return best;
}

// carry distance ignoring the wall (used for home-run distance readouts)
function projectedDistance(start, vel) {
  const p = start.clone(), v = vel.clone();
  for (let t = 0; t < 12 && p.y > 0; t += SIM_DT) {
    const speed = v.length(), hs = Math.hypot(v.x, v.z);
    v.x += -DRAG * speed * v.x * SIM_DT;
    v.z += -DRAG * speed * v.z * SIM_DT;
    v.y += (-GRAVITY - DRAG * speed * v.y + LIFT * speed * hs) * SIM_DT;
    p.addScaledVector(v, SIM_DT);
  }
  return Math.hypot(p.x, p.z);
}

export function throwTime(from, to, speed = 31) {
  return 0.55 + from.distanceTo(to) / speed;
}

export const FIRST_BASE = BASES.first;
