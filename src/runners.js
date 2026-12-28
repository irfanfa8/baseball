import * as THREE from 'three';
import { BASES } from './constants.js';

// base index: 0 = home (batter), 1 = first, 2 = second, 3 = third, 4 = scored (home plate)
const BASE_POS = [BASES.home, BASES.first, BASES.second, BASES.third, BASES.home];
const BATTER_SPOT = new THREE.Vector3(-0.82, 0, 0.05);

function leadOff(base) {
  // a couple of steps off the bag toward the next base, slightly behind the base line
  const from = BASE_POS[base], to = BASE_POS[base + 1];
  return from.clone().lerp(to, 2.2 / from.distanceTo(to));
}

/** Visual base runners. Game logic stays in game.js; this only mirrors it on the field. */
export class BaseRunners {
  constructor(scene, runners) {
    this.runners = runners;
    for (const r of runners) scene.add(r.group);
    this.onBase = [null, null, null]; // runner object standing on 1st/2nd/3rd
  }

  hideAll() {
    for (const r of this.runners) {
      r.group.visible = false;
      r.pending = 0;
      r.path = [];
    }
    this.onBase = [null, null, null];
  }

  // snap runners to the current base state
  layout(bases) {
    this.hideAll();
    let k = 0;
    for (let i = 0; i < 3; i++) {
      if (!bases[i]) continue;
      const r = this.runners[k++];
      r.place(leadOff(i + 1), BASES.home);
      this.onBase[i] = r;
    }
  }

  freeRunner() {
    return this.runners.find((r) => !r.group.visible && !(r.pending > 0) && !this.onBase.includes(r));
  }

  /**
   * Animate a list of moves: { from: 0..3, to: 1..4, out: bool }.
   * from = 0 is the batter leaving the box.
   */
  play(moves, batterDelay = 0.35) {
    for (const m of moves) {
      let r;
      let delay = 0;
      if (m.from === 0) {
        r = this.freeRunner();
        if (!r) continue;
        r.place(BATTER_SPOT.clone(), BASES.first);
        // appear once the batter has finished the swing / dropped the bat
        r.group.visible = false;
        r.pending = batterDelay;
      } else {
        r = this.onBase[m.from - 1];
        if (!r) continue;
        this.onBase[m.from - 1] = null;
      }
      const pts = [];
      for (let b = m.from + 1; b <= m.to; b++) pts.push(BASE_POS[b].clone());
      if (m.out) {
        // runner is retired: stop short of the bag, then jog off toward the dugout
        const last = pts[pts.length - 1];
        const prev = BASE_POS[m.to - 1];
        pts[pts.length - 1] = prev.clone().lerp(last, 0.92);
        const dugout = new THREE.Vector3(m.to <= 1 ? 14 : -14, 0, 4);
        pts.push(pts[pts.length - 1].clone().lerp(dugout, 0.25));
      } else if (m.to >= 4) {
        // scored: cross the plate and keep going a few steps
        pts.push(new THREE.Vector3(-3, 0, 4));
      }
      r.runPath(pts, delay, (runner) => {
        if (m.out || m.to >= 4) runner.group.visible = false;
      });
    }
  }

  get busy() {
    return this.runners.some((r) => r.busy || r.pending > 0);
  }

  update(dt) {
    for (const r of this.runners) r.update(dt);
  }
}
