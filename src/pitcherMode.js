import * as THREE from 'three';
import { ZONE, BALL_RADIUS, MOUND_Z } from './constants.js';
import { PITCH_TYPES, PitchFlight, isStrike } from './pitch.js';

// Top of the 9th: you are the pitcher protecting a lead against a CPU lineup.
// home = CPU (batting team) runs, away = your runs.
export const PITCHER_LEVELS = [
  { name: 'Shut the Door', desc: 'Up 4-2. Bases empty, 0 outs.', home: 2, away: 4, bases: [0, 0, 0], outs: 0, skill: 0.85 },
  { name: 'Tight Spot', desc: 'Up 3-2. Runner on 1st, 1 out.', home: 2, away: 3, bases: [1, 0, 0], outs: 1, skill: 0.92 },
  { name: 'In a Jam', desc: 'Up 2-1. Runners on 2nd & 3rd, 1 out.', home: 1, away: 2, bases: [0, 1, 1], outs: 1, skill: 0.98 },
  { name: 'Bases Juiced', desc: 'Up 5-3. Bases loaded, 0 outs.', home: 3, away: 5, bases: [1, 1, 1], outs: 0, skill: 1.02 },
  { name: 'One-Run Save', desc: 'Up 1-0. Bases empty, 0 outs. Heart of the order.', home: 0, away: 1, bases: [0, 0, 0], outs: 0, skill: 1.1 },
];

export const PITCHER_REPERTOIRE = ['fastball', 'sinker', 'cutter', 'slider', 'curveball', 'changeup'];

const DEFAULT_RELEASE = new THREE.Vector3(-0.3, 2.0, MOUND_Z + 0.75);
const rand = (a, b) => a + Math.random() * (b - a);
const clamp01 = (x) => Math.min(1, Math.max(0, x));

export function installPitcherMode(Game) {
  const P = Game.prototype;

  P.initPitcherMode = function () {
    // dashed preview path from the release point to the target
    const n = 48;
    this.previewN = n;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
    this.preview = new THREE.Line(
      geo,
      new THREE.LineDashedMaterial({ color: '#ffffff', dashSize: 0.35, gapSize: 0.22, transparent: true, opacity: 0.95, depthTest: false })
    );
    this.preview.renderOrder = 12;
    this.preview.frustumCulled = false;
    this.preview.visible = false;
    this.scene.add(this.preview);
    // landing ring for the preview
    this.previewRing = new THREE.Mesh(
      new THREE.RingGeometry(0.05, 0.065, 32),
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide })
    );
    this.previewRing.renderOrder = 13;
    this.previewRing.visible = false;
    this.scene.add(this.previewRing);
    this.lastRelease = DEFAULT_RELEASE.clone();
    this.meter = { u: 0, dir: 1 };
  };

  P.startPitcherMode = function () {
    const lv = PITCHER_LEVELS[this.levelIndex];
    this.level = lv;
    this.home = lv.home;
    this.away = lv.away;
    this.startHome = lv.home;
    this.bases = [...lv.bases];
    this.outs = lv.outs;
    this.startOuts = this.outs;
    this.balls = 0;
    this.strikes = 0;
    this.speedBoost = 1;
    this.stats = { hits: 0, hr: 0, pa: 0, k: 0 };
    this.catcher.group.visible = true;
    this.pci.scale.setScalar(0.075);
    this.pciRing.material.color.set('#48dbfb');
  };

  P.beginPitcherTurn = function () {
    this.swung = false;
    this.evaluated = false;
    this.contactMade = false;
    this.cpu = null;
    this.play = null;
    this.outcome = null;
    this.batter.resetSwing();
    this.fielders.forEach((f) => f.reset());
    this.ui.hidePitchInfo();
    this.ui.hideBanner();
    this.pitchType = null;
    this.input.enabled = false;
    this.ui.showPitchSelect(PITCHER_REPERTOIRE.map((k) => ({ key: k, ...PITCH_TYPES[k] })), (k) => this.selectPitch(k));
    this.ui.setPitcherHint('Choose a pitch');
    this.toState('select');
  };

  P.selectPitch = function (type) {
    if (!this.pitchingNow || (this.state !== 'select' && this.state !== 'aim')) return;
    this.pitchType = type;
    this.ui.markPitch(type);
    this.input.enabled = true;
    this.preview.material.color.set(PITCH_TYPES[type].color);
    this.previewRing.material.color.set(PITCH_TYPES[type].color);
    this.ui.setPitcherHint(document.body.classList.contains('touch') ? 'Drag to aim, tap to set the target' : 'Move the mouse to aim, click to set the target');
    this.toState('aim');
  };

  P.updatePreview = function () {
    const t = new THREE.Vector3(this.input.aim.x, this.input.aim.y, 0);
    const f = new PitchFlight(this.pitchType, this.lastRelease, t, 1, 1);
    const pos = this.preview.geometry.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < this.previewN; i++) {
      f.positionAt(i / (this.previewN - 1), v);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    pos.needsUpdate = true;
    this.preview.computeLineDistances();
    this.preview.visible = true;
    this.previewRing.position.set(t.x, t.y, 0.03);
    this.previewRing.visible = true;
    this.catcher.setTarget(t.x, t.y);
  };

  // tap / click / space in pitcher mode
  P.pitcherTap = function () {
    if (this.state === 'aim' && this.pitchType) {
      this.pTarget = new THREE.Vector3(this.input.aim.x, this.input.aim.y, 0);
      this.updatePreview();
      this.meter.u = 0;
      this.meter.dir = 1;
      this.ui.hidePitchSelect();
      this.ui.showMeter(this.diff.green);
      this.ui.setPitcherHint('Stop the needle in the green!');
      this.toState('meter');
    } else if (this.state === 'meter') {
      this.throwPitch();
    }
  };

  P.updateMeter = function (dt) {
    const m = this.meter;
    m.u += m.dir * dt * this.diff.meterSpeed * 2;
    if (m.u >= 1) {
      m.u = 2 - m.u;
      m.dir = -1;
    } else if (m.u <= 0) {
      m.u = -m.u;
      m.dir = 1;
    }
    this.ui.setMeter(m.u);
  };

  P.throwPitch = function () {
    const u = this.meter.u;
    const d = Math.abs(u - 0.5);
    const g = this.diff.green / 2;
    let quality, err, label, color;
    if (d <= g) {
      // in the green: on target
      quality = 1 - (d / g) * 0.15;
      err = (d / g) * 0.02;
      label = d < g * 0.45 ? 'PERFECT!' : 'GREAT';
      color = '#2ecc71';
      this.speedBoost = 1.03;
    } else {
      const miss = (d - g) / (0.5 - g);
      quality = Math.max(0, 0.7 - miss * 0.9);
      err = 0.06 + miss * 0.42;
      label = miss < 0.3 ? 'GOOD' : miss < 0.65 ? 'OFF TARGET' : 'WILD!';
      color = miss < 0.3 ? '#f1c40f' : '#ff6b5a';
      this.speedBoost = 1 - miss * 0.04;
    }
    const a = Math.random() * Math.PI * 2;
    const target = this.pTarget.clone().add(new THREE.Vector3(Math.cos(a) * err, Math.sin(a) * err, 0));
    target.y = THREE.MathUtils.clamp(target.y, 0.1, 1.8);
    this.pitchQuality = quality;
    this.nextPitch = { type: this.pitchType, target };
    this.ui.hideMeter(u);
    this.ui.flashTiming(label, color);
    this.ui.setPitcherHint('');
    this.preview.visible = false;
    this.input.enabled = false;
    if (this.mode === 'mp') this.mpSendPitch();
    this.pitcher.startPitch();
    this.toState('windup');
  };

  P.releasePitcherMode = function (release) {
    const { type, target } = this.nextPitch;
    // this.flight was already created by Game.releasePitch
    this.lastRelease.copy(release);
    this.catcher.setTarget(target.x, target.y);
    // show the real pitch path as it flies
    this.trail.visible = true;
    const pos = this.trailGeo.attributes.position;
    for (let i = 0; i < this.trailN; i++) pos.setXYZ(i, release.x, release.y, release.z);
    pos.needsUpdate = true;
    this.trail.material.color.set(PITCH_TYPES[type].color);
    if (this.mode === 'pitcher') this.cpuPlan();
  };

  P.updatePitchTrail = function () {
    const bp = this.ball.position;
    const pos = this.trailGeo.attributes.position;
    for (let i = this.trailN - 1; i > 0; i--) pos.setXYZ(i, pos.getX(i - 1), pos.getY(i - 1), pos.getZ(i - 1));
    pos.setXYZ(0, bp.x, bp.y, Math.min(bp.z, 0.5));
    pos.needsUpdate = true;
  };

  // ------------------------------------------------------------ CPU batter
  P.cpuPlan = function () {
    const f = this.flight;
    const t = f.target;
    const strike = isStrike(t);
    const midY = (ZONE.top + ZONE.bottom) / 2;
    const ex = Math.abs(t.x) / (ZONE.halfWidth + 0.04);
    const ey = Math.abs(t.y - midY) / ((ZONE.top - ZONE.bottom) / 2 + 0.04);
    const edge = Math.max(ex, ey); // < 1 inside the zone, 0 = middle
    const q = this.pitchQuality;
    const skill = this.level.skill * this.diff.cpuSkill;
    const breaking = PITCH_TYPES[f.type].breaking;

    let swingP;
    if (strike) swingP = 0.56 + 0.14 * this.strikes + (edge < 0.6 ? 0.12 : 0) - (breaking ? 0.06 : 0);
    else {
      swingP = 0.36 + 0.15 * this.strikes - (edge - 1) * 1.6 + (breaking ? 0.08 : 0) - q * 0.05;
      if (this.balls === 3) swingP *= 0.6;
      swingP = THREE.MathUtils.clamp(swingP, 0.03, 0.6);
    }
    const win = this.diff.window;
    const plan = { swing: Math.random() < swingP * (0.9 + 0.1 * skill), contact: false };
    if (plan.swing) {
      let contactP = (strike ? 0.82 : 0.48) - 0.3 * q - 0.15 * Math.min(edge, 1) - (breaking ? 0.06 : 0);
      contactP = THREE.MathUtils.clamp(contactP * skill, 0.08, 0.92);
      plan.contact = Math.random() < contactP;
      if (plan.contact) {
        // how squarely the CPU barrels it up
        const c = clamp01(Math.pow(Math.random(), 0.8) * (1.1 - 0.45 * q - 0.25 * Math.min(edge, 1)) * skill + 0.08);
        plan.timing = (Math.random() < 0.5 ? -1 : 1) * (1 - c) * win * rand(0.3, 0.95);
        const R = 0.14 + BALL_RADIUS;
        const pd = (1 - c) * R * rand(0.4, 0.95);
        const pa = Math.random() * Math.PI * 2;
        plan.dx = Math.cos(pa) * pd;
        plan.dy = Math.sin(pa) * pd;
        plan.R = R;
      } else {
        // fooled: swing clearly early or late
        plan.timing = (Math.random() < (breaking ? 0.7 : 0.35) ? -1 : 1) * win * rand(1.15, 1.9);
        plan.dx = rand(-0.15, 0.15);
        plan.dy = rand(-0.15, 0.15);
      }
      plan.swingAt = this.arrivalClock + plan.timing - 0.14;
    }
    this.cpu = plan;
  };

  P.updateCpuSwing = function () {
    const c = this.cpu;
    if (!c || !c.swing || this.swung || this.clock < c.swingAt) return;
    this.swung = true;
    this.swingClock = this.clock;
    this.contactClock = this.arrivalClock + c.timing;
    const t = this.flight.target;
    this.batter.setAim(t.x - c.dx, t.y - c.dy);
    this.batter.swing();
    this.sound.whoosh();
  };

  P.cpuContact = function () {
    this.evaluated = true;
    const c = this.cpu;
    if (!c.contact) {
      this.ui.flashTiming('SWING & MISS!', '#2ecc71');
      return;
    }
    const f = this.flight;
    const hit = this.battedBall(c.timing, c.dx, c.dy, c.R, this.diff.window);
    this.contactMade = true;
    this.hitInfo = hit;
    this.sound.crack(hit.power);
    this.ui.showPitchInfo(f.info.name, f.kmh);
    this.startPlay(new THREE.Vector3(f.target.x, f.target.y, 0), hit.vel);
    // cut to the broadcast camera behind home plate for the batted ball
    this.camera.position.set(0, 4, 9);
    this._look.set(f.target.x, f.target.y, -2);
  };

  P.setPitcherCamera = function (snap = false) {
    // high over the pitcher's glove-side shoulder, like a TV pitching view
    this.camPos.set(0.85, 3.3, MOUND_Z - 5.4);
    this.camLook.set(0, 0.8, 0);
    this.camFov = 10.5;
    if (snap) {
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
      this._look = this.camLook.clone();
    } else {
      this.camera.position.lerp(this.camPos, 0.2);
      this._look.lerp(this.camLook, 0.2);
      this.camera.lookAt(this._look);
    }
  };

  P.pitcherEndCheck = function () {
    if (this.home >= this.away) return this.endGame(false);
    if (this.outs >= 3) return this.endGame(true);
    return null;
  };
}
