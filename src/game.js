import * as THREE from 'three';
import { BALL_RADIUS, CONTACT_DELAY, DIFFICULTY, ZONE, BASES, fenceR } from './constants.js';
import { PitchFlight, choosePitch, isStrike, REPERTOIRES } from './pitch.js';
import { simulateBattedBall, findFieldingPlay, throwTime, SIM_DT } from './physics.js';
import { installPitcherMode, PITCHER_LEVELS } from './pitcherMode.js';
import { installMultiplayer } from './mp.js';

export const LEVELS = [
  { name: 'Walk-Off Hero', desc: 'Tied 3-3. Runner on 2nd, 2 outs.', home: 3, away: 3, bases: [0, 1, 0], outs: 2, rep: 0, speed: 0.95 },
  { name: 'Bring Him Home', desc: 'Tied 1-1. Runner on 3rd, 1 out.', home: 1, away: 1, bases: [0, 0, 1], outs: 1, rep: 0, speed: 0.97 },
  { name: 'Gap Power', desc: 'Down 2-3. Runners on 1st & 2nd, 1 out.', home: 2, away: 3, bases: [1, 1, 0], outs: 1, rep: 1, speed: 0.98 },
  { name: 'Two-Out Rally', desc: 'Down 4-5. Runner on 1st, 2 outs.', home: 4, away: 5, bases: [1, 0, 0], outs: 2, rep: 1, speed: 1.0 },
  { name: 'Grand Opportunity', desc: 'Down 2-5. Bases loaded, 2 outs.', home: 2, away: 5, bases: [1, 1, 1], outs: 2, rep: 2, speed: 1.0 },
  { name: 'Leadoff Spark', desc: 'Down 3-4. Bases empty, 0 outs.', home: 3, away: 4, bases: [0, 0, 0], outs: 0, rep: 2, speed: 1.02 },
  { name: 'Big Inning', desc: 'Down 1-3. Bases empty, 0 outs.', home: 1, away: 3, bases: [0, 0, 0], outs: 0, rep: 3, speed: 1.03 },
  { name: 'Full Count', desc: 'Down 5-6. Runners on 2nd & 3rd, 2 outs, 3-2 count.', home: 5, away: 6, bases: [0, 1, 1], outs: 2, balls: 3, strikes: 2, rep: 3, speed: 1.04 },
  { name: 'Ace on the Mound', desc: 'Down 0-2. Runner on 1st, 1 out.', home: 0, away: 2, bases: [1, 0, 0], outs: 1, rep: 4, speed: 1.06 },
  { name: 'Game 7', desc: 'Down 4-7. Bases empty, 0 outs. Win it all!', home: 4, away: 7, bases: [0, 0, 0], outs: 0, rep: 4, speed: 1.08 },
];

const rand = (a, b) => a + Math.random() * (b - a);
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const deg = THREE.MathUtils.degToRad;

function makeBallTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#f7f3ea';
  g.fillRect(0, 0, 256, 128);
  g.strokeStyle = '#c0392b';
  g.lineWidth = 3;
  for (const off of [0, 128]) {
    g.beginPath();
    for (let x = 0; x <= 128; x += 2) {
      const y = 64 + Math.sin((x / 128) * Math.PI * 2) * 34 * (off ? -1 : 1);
      if (x === 0) g.moveTo(x + off, y);
      else g.lineTo(x + off, y);
    }
    g.stroke();
    // stitches
    for (let x = 4; x < 128; x += 8) {
      const y = 64 + Math.sin((x / 128) * Math.PI * 2) * 34 * (off ? -1 : 1);
      g.beginPath();
      g.moveTo(x + off - 3, y - 4);
      g.lineTo(x + off + 3, y + 4);
      g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export { PITCHER_LEVELS };

export class Game {
  constructor({ scene, camera, stadium, batter, pitcher, catcher, fielders, runners, sound, ui, input }) {
    Object.assign(this, { scene, camera, stadium, batter, pitcher, catcher, fielders, runners, sound, ui, input });
    this.state = 'idle';
    this.clock = 0;
    this.diff = DIFFICULTY.rookie;
    this.paused = false;

    // Ball
    this.ball = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_RADIUS, 20, 14),
      new THREE.MeshStandardMaterial({ map: makeBallTexture(), roughness: 0.5, emissive: '#ffffff', emissiveIntensity: 0.18 })
    );
    this.ball.castShadow = true;
    scene.add(this.ball);
    this.ballShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: stadium.shadowTex, transparent: true, depthWrite: false })
    );
    this.ballShadow.position.y = 0.04;
    scene.add(this.ballShadow);

    // Trail for batted balls
    this.trailN = 40;
    this.trailGeo = new THREE.BufferGeometry();
    this.trailGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(this.trailN * 3), 3));
    this.trail = new THREE.Line(this.trailGeo, new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55 }));
    this.trail.frustumCulled = false;
    this.trail.visible = false;
    scene.add(this.trail);

    // Strike zone frame
    const z = ZONE;
    const zoneGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-z.halfWidth, z.bottom, 0), new THREE.Vector3(z.halfWidth, z.bottom, 0),
      new THREE.Vector3(z.halfWidth, z.top, 0), new THREE.Vector3(-z.halfWidth, z.top, 0),
    ]);
    this.zone = new THREE.LineLoop(zoneGeo, new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.45, depthTest: false }));
    this.zone.renderOrder = 10;
    const fill = new THREE.Mesh(
      new THREE.PlaneGeometry(z.halfWidth * 2, z.top - z.bottom),
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.06, depthTest: false, depthWrite: false })
    );
    fill.position.set(0, (z.top + z.bottom) / 2, 0);
    this.zone.add(fill);
    scene.add(this.zone);

    // Batting circle (PCI)
    this.pci = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({ color: '#ffd23f', transparent: true, opacity: 0.9, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
    this.pciRing = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48), ringMat);
    this.pciDot = new THREE.Mesh(new THREE.CircleGeometry(0.12, 20), ringMat);
    this.pciFill = new THREE.Mesh(new THREE.CircleGeometry(0.9, 40), new THREE.MeshBasicMaterial({ color: '#ffd23f', transparent: true, opacity: 0.12, depthTest: false, depthWrite: false }));
    for (const m of [this.pciFill, this.pciRing, this.pciDot]) {
      m.renderOrder = 11;
      this.pci.add(m);
    }
    this.pci.position.z = 0.02;
    scene.add(this.pci);

    // Pitch location hint (Rookie)
    this.marker = new THREE.Mesh(
      new THREE.RingGeometry(0.03, 0.045, 24),
      new THREE.MeshBasicMaterial({ color: '#ff5a3c', transparent: true, opacity: 0.9, depthTest: false, depthWrite: false })
    );
    this.marker.renderOrder = 12;
    this.marker.visible = false;
    scene.add(this.marker);

    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
    this.camFov = 45;
    this.setBattingCamera(true);
    this.showBattingUI(false);
    this.initPitcherMode();
  }

  // modes where count, outs and base runners matter
  get usesBases() {
    return this.mode === 'clutch' || this.mode === 'pitcher' || this.mode === 'mp';
  }

  // true while the local player is the one pitching (pitcher mode, or the pitching half online)
  get pitchingNow() {
    return this.mode === 'pitcher' || (this.mode === 'mp' && !this.mpBatting);
  }

  // ---------------------------------------------------------------- setup
  start(mode, levelIndex, diffKey, net = null) {
    this.mode = mode;
    this.levelIndex = levelIndex ?? 0;
    this.diff = DIFFICULTY[diffKey] || DIFFICULTY.rookie;
    const lv = mode === 'clutch' ? LEVELS[this.levelIndex] : null;
    this.level = lv;
    this.home = lv ? lv.home : 0;
    this.away = lv ? lv.away : 0;
    this.bases = lv ? [...lv.bases] : [0, 0, 0];
    this.outs = lv ? lv.outs : 0;
    this.startOuts = this.outs;
    this.balls = lv?.balls ?? 0;
    this.strikes = lv?.strikes ?? 0;
    this.repertoire = REPERTOIRES[lv ? lv.rep : mode === 'derby' ? 0 : 1];
    this.speedBoost = lv ? lv.speed : 1;
    this.hrCount = 0;
    this.longest = 0;
    this.totalDist = 0;
    this.derbyOuts = 0;
    this.pitchCount = 0;
    this.stats = { hits: 0, hr: 0, pa: 0 };
    this.paused = false;
    this.pciScale = this.diff.pciR;
    this.pci.scale.setScalar(this.pciScale);
    this.pciRing.material.color.set('#ffd23f');
    this.catcher.group.visible = false;
    this.ui.setActionLabel(mode === 'pitcher' ? 'THROW' : 'SWING');
    if (mode === 'pitcher') this.startPitcherMode();
    else if (mode === 'mp') this.startMultiplayer(net);
    else this.ui.hideBanner();
    this.fielders.forEach((f) => f.reset());
    this.batter.resetSwing();
    this.batter.group.visible = true;
    this.batterHideAt = 0;
    this.runners.layout(this.bases);
    this.ui.updateBoard(this);
    this.toState('ready', mode === 'mp' ? 2.6 : 1.4);
    this.showBattingUI(true);
    this.setBattingCamera(true);
  }

  stop() {
    this.state = 'idle';
    this.input.enabled = false;
    this.showBattingUI(false);
    this.ball.visible = false;
    this.ballShadow.visible = false;
    this.trail.visible = false;
    this.runners.hideAll();
    this.batter.group.visible = true;
    this.batterHideAt = 0;
    this.catcher.group.visible = false;
    this.preview.visible = false;
    this.previewRing.visible = false;
    this.ui.hidePitchSelect();
    this.ui.hideMeter();
    this.ui.setPitcherHint('');
  }

  toState(s, wait = 0) {
    this.state = s;
    this.timer = 0;
    this.wait = wait;
  }

  showBattingUI(v) {
    this.zone.visible = v;
    this.pci.visible = v;
    if (!v) this.marker.visible = false;
  }

  // ---------------------------------------------------------------- input
  swing() {
    if (this.paused) return;
    if (this.pitchingNow) return this.pitcherTap();
    if (this.state !== 'windup' && this.state !== 'pitch') return;
    if (this.swung) return;
    if (this.state === 'windup' && this.pitcher.t < this.pitcher.releaseTime - 0.12) return;
    this.swung = true;
    this.swingClock = this.clock;
    this.contactClock = this.clock + CONTACT_DELAY;
    this.batter.setAim(this.input.aim.x, this.input.aim.y);
    this.batter.swing();
    this.sound.whoosh();
    this.pciRing.material.color.set('#ffffff');
    if (this.mode === 'mp') this.mpSendSwing();
  }

  // ---------------------------------------------------------------- loop
  update(dt) {
    if (this.paused || this.state === 'idle') return;
    this.clock += dt;
    this.timer += dt;

    if (this.batterHideAt && this.clock >= this.batterHideAt) {
      this.batter.group.visible = false;
      this.batterHideAt = 0;
    }

    const aim = this.input.aim;
    if (this.input.enabled && this.state !== 'meter') {
      this.pci.position.x = aim.x;
      this.pci.position.y = aim.y;
    }

    switch (this.state) {
      case 'ready':
        this.setBattingCamera();
        this.ball.visible = false;
        this.ballShadow.visible = false;
        if (this.timer > this.wait) {
          if (this.pitchingNow) this.beginPitcherTurn();
          else if (this.mode === 'mp') this.mpBeginBatTurn();
          else this.beginPitch();
        }
        break;
      case 'waitPitch':
        this.setBattingCamera();
        this.ball.visible = false;
        if (this.mp.pendingPitch) this.mpStartRemotePitch(this.mp.pendingPitch);
        break;
      case 'select':
        this.setBattingCamera();
        this.pitcher.handWorld(this.ball.position);
        this.ball.visible = true;
        break;
      case 'aim':
        this.setBattingCamera();
        this.pitcher.handWorld(this.ball.position);
        this.updatePreview();
        break;
      case 'meter':
        this.setBattingCamera();
        this.pitcher.handWorld(this.ball.position);
        this.updateMeter(dt);
        break;
      case 'windup':
        this.setBattingCamera();
        this.pitcher.handWorld(this.ball.position);
        this.ball.visible = true;
        if (this.pitcher.t >= this.pitcher.releaseTime) this.releasePitch();
        break;
      case 'pitch':
        this.setBattingCamera();
        if (this.mode === 'pitcher') {
          this.updateCpuSwing();
          this.updatePitch(dt);
          if (this.state === 'pitch') this.updatePitchTrail();
        } else if (this.mode === 'mp' && this.pitchingNow) this.mpPitcherUpdate();
        else this.updatePitch(dt);
        break;
      case 'play':
        this.updatePlay(dt);
        break;
      case 'result':
        if (this.play) this.updatePlay(dt, true);
        // let the runners finish their trip before resetting the field (capped)
        if (this.timer > this.wait && (!this.runners.busy || this.timer > this.wait + 3)) this.afterResult();
        break;
      default:
        break;
    }
  }

  beginPitch() {
    this.swung = false;
    this.evaluated = false;
    this.contactMade = false;
    this.play = null;
    this.outcome = null;
    this.batter.resetSwing();
    this.pciRing.material.color.set('#ffd23f');
    this.fielders.forEach((f) => f.reset());
    const p = choosePitch({ repertoire: this.repertoire, balls: this.balls, strikes: this.strikes, derby: this.mode !== 'clutch' });
    this.nextPitch = p;
    this.pitcher.startPitch();
    this.input.enabled = true;
    this.ui.hidePitchInfo();
    this.toState('windup');
  }

  releasePitch() {
    const release = this.pitcher.handWorld(new THREE.Vector3());
    const { type, target } = this.nextPitch;
    this.releaseClock = this.clock;
    this.pitchCount++;
    if (this.pitchingNow) {
      this.flight = new PitchFlight(type, release, target, this.mode === 'mp' ? this.diff.flightFactor : 1.3, this.speedBoost);
      if (this.mode === 'mp') this.flight.setKmh(this.mpKmh);
      this.arrivalClock = this.clock + this.flight.duration;
      this.releasePitcherMode(release);
      this.ball.scale.setScalar(1.6);
      this.toState('pitch');
      return;
    }
    this.flight = new PitchFlight(type, release, target, this.diff.flightFactor, this.speedBoost);
    if (this.mode === 'mp') this.flight.setKmh(this.mpKmh);
    this.arrivalClock = this.clock + this.flight.duration;
    if (this.diff.showTarget) {
      this.marker.position.copy(target).setZ(0.03);
      this.marker.visible = true;
    }
    this.ball.scale.setScalar(2.2);
    this.toState('pitch');
  }

  updatePitch() {
    const f = this.flight;
    const s = (this.clock - this.releaseClock) / f.duration;
    const pos = f.positionAt(Math.min(s, 1 + 1.0 / Math.max(0.1, f.endVel.length())), this.ball.position);
    this.ball.rotation.x += 0.6;
    this.ball.visible = pos.z < 0.6 || this.contactMade;
    this.ballShadow.visible = true;
    this.ballShadow.position.set(pos.x, 0.04, pos.z);
    this.ballShadow.scale.setScalar(0.25);

    const win = this.diff.window;
    if (this.swung && !this.evaluated) {
      if (this.contactClock < this.arrivalClock - win) {
        if (this.clock >= this.contactClock) this.swingMiss('EARLY');
      } else if (this.clock >= Math.max(this.arrivalClock, this.contactClock)) {
        const timing = this.contactClock - this.arrivalClock;
        if (Math.abs(timing) > win) this.swingMiss('LATE');
        else if (this.mode === 'pitcher') this.cpuContact();
        else this.tryContact(timing);
      }
      if (this.state !== 'pitch') return;
    }

    if (s >= 1 && !this.caught && pos.z >= 0.95) {
      this.caught = true;
      this.sound.mitt();
    }
    if (s < 1) this.caught = false;

    if (this.clock > this.arrivalClock + win + 0.25 && (!this.swung || this.evaluated)) {
      this.input.enabled = false;
      this.marker.visible = false;
      const pitchName = `${f.info.name}`;
      this.ui.showPitchInfo(pitchName, f.kmh);
      if (this.swung) this.resolvePitch('swinging');
      else this.resolvePitch(isStrike(f.target) ? 'called' : 'ball');
    }
  }

  swingMiss(label) {
    this.evaluated = true;
    if (this.mode === 'pitcher') return this.ui.flashTiming('SWING & MISS!', '#2ecc71');
    this.ui.flashTiming(label === 'EARLY' ? 'EARLY' : label === 'LATE' ? 'LATE' : 'MISS', '#ff8a7a');
  }

  tryContact(timing) {
    this.evaluated = true;
    const f = this.flight;
    const aim = this.input.aim;
    const R = this.diff.pciR + BALL_RADIUS;
    const dx = f.target.x - aim.x;
    const dy = f.target.y - aim.y;
    const dist = Math.hypot(dx, dy);
    if (dist > R) {
      this.ui.flashTiming('MISS', '#ff8a7a');
      return;
    }
    const win = this.diff.window;
    const hit = this.battedBall(timing, dx, dy, R, win);
    const { ev, la, spray, perfect, power, vel } = hit;
    const start = new THREE.Vector3(f.target.x, f.target.y, 0);
    this.contactMade = true;
    this.hitInfo = { ev, la, spray, perfect, power };
    this.sound.crack(power);
    const t = Math.abs(timing) < win * 0.22 ? (perfect ? 'PERFECT!' : 'GOOD') : timing < 0 ? 'EARLY' : 'LATE';
    this.ui.flashTiming(t, perfect ? '#ffd23f' : t === 'GOOD' ? '#9fffa8' : '#ffffff');
    this.ui.showPitchInfo(f.info.name, f.kmh);
    this.startPlay(start, vel);
  }

  /**
   * Batted-ball launch from swing timing (s, negative = early) and the offset (dx, dy) between
   * the ball and the sweet spot. Shared by the player's swing and the CPU batter.
   */
  battedBall(timing, dx, dy, R, win) {
    const dist = Math.hypot(dx, dy);
    const posQ = clamp01(1 - dist / R);
    const timeQ = clamp01(1 - Math.abs(timing) / win);
    const power = clamp01(0.55 * timeQ + 0.45 * posQ);
    const perfect = timeQ > 0.78 && posQ > 0.7;
    let vel, ev, la, spray;
    if (posQ < 0.18) {
      // foul tip off the end of the bat
      ev = rand(14, 22);
      la = rand(20, 60);
      vel = new THREE.Vector3(rand(-0.6, 0.6), Math.sin(deg(la)), rand(0.3, 1)).normalize().multiplyScalar(ev);
      spray = 0;
    } else {
      ev = 22 + 31 * Math.pow(power, 0.75) + rand(-1.2, 1.2) + (perfect ? 2 : 0);
      la = 18 + (dy / R) * 46 + rand(-4, 4);
      if (perfect) la = THREE.MathUtils.lerp(la, 27, 0.35);
      la = THREE.MathUtils.clamp(la, -25, 75);
      spray = (timing / win) * 44 + rand(-6, 6) - (dx / R) * 6;
      const sr = deg(spray), lr = deg(la);
      vel = new THREE.Vector3(Math.sin(sr) * Math.cos(lr), Math.sin(lr), -Math.cos(sr) * Math.cos(lr)).multiplyScalar(ev);
    }
    return { vel, ev, la, spray, perfect, power };
  }

  // ---------------------------------------------------------------- batted ball
  // forcedOutcome: multiplayer replay of the outcome decided on the batter's side
  startPlay(start, vel, forcedOutcome = null) {
    this.input.enabled = false;
    this.marker.visible = false;
    const sim = simulateBattedBall(start, vel);
    const play = sim.foul || (sim.hr && !this.fieldersCanRob(sim)) ? null : findFieldingPlay(sim, this.fielders);
    this.sim = sim;
    this.play = { sim, field: play, t: 0, phase: 'flight', throwFrom: null, throwTo: null, throwT: 0, catchAt: 0 };
    this.outcome = forcedOutcome || this.decideOutcome(sim, play);
    if (this.mode === 'mp' && !forcedOutcome) {
      if (this.outcome.kind !== 'foul') this.outcome.plan = this.planAdvance(this.outcome);
      this.mpSendPlay(start, vel, this.outcome);
    }
    if (this.outcome.kind !== 'foul') {
      if (!this.outcome.plan) this.outcome.plan = this.planAdvance(this.outcome);
      this.runners.play(this.outcome.plan.moves, 0.4);
      this.batterHideAt = this.clock + 0.4;
    }
    this.ball.scale.setScalar(2.0);
    this.trail.visible = true;
    const pos = this.trailGeo.attributes.position;
    for (let i = 0; i < this.trailN; i++) pos.setXYZ(i, start.x, start.y, start.z);
    pos.needsUpdate = true;

    // send fielders
    if (play) {
      play.fielder.target = play.point.clone().setY(0);
      // backup: the next closest fielder drifts toward the ball
      let best = null, bd = Infinity;
      for (const f of this.fielders) {
        if (f === play.fielder) continue;
        const d = f.home.distanceTo(play.point);
        if (d < bd) { bd = d; best = f; }
      }
      if (best) best.target = best.home.clone().lerp(play.point.clone().setY(0), 0.5);
      // first baseman covers the bag on infield grounders
      const fb = this.fielders.find((f) => f.name === '1B');
      if (fb && fb !== play.fielder && !play.inAir && Math.hypot(play.point.x, play.point.z) < 45) fb.target = BASES.first.clone().add(new THREE.Vector3(-0.4, 0, 0.4));
    } else if (!sim.foul) {
      const of = this.fielders.filter((f) => ['LF', 'CF', 'RF'].includes(f.name));
      const end = (sim.hr ? sim.hr.p : sim.samples[sim.samples.length - 1].p).clone().setY(0);
      let best = of[0];
      for (const f of of) if (f.home.distanceTo(end) < best.home.distanceTo(end)) best = f;
      const r = fenceR(Math.atan2(end.x, -end.z)) - 1;
      best.target = end.clone().setLength(Math.min(end.length(), r));
    }
    this.toState('play');
  }

  fieldersCanRob() {
    return false;
  }

  decideOutcome(sim, play) {
    const dist = Math.round(sim.distance);
    const info = this.hitInfo;
    const sub = `EV ${Math.round(info.ev * 3.6)} km/h • LA ${Math.round(info.la)}° • ${dist} m`;
    if (sim.foul) return { kind: 'foul', title: 'FOUL BALL', sub: '' };
    if (sim.hr) return { kind: 'hr', bases: 4, title: 'HOME RUN!', sub, gold: true, dist };
    if (!play) return { kind: 'hit', bases: 2, title: 'DOUBLE', sub, dist };
    const pd = Math.hypot(play.point.x, play.point.z);
    if (play.inAir) {
      let title = 'FLY OUT';
      if (info.la < 16) title = 'LINE OUT';
      else if (info.la > 45 && pd < 65) title = 'POP OUT';
      const sac = this.usesBases && this.bases[2] && this.outs < 2 && pd > 65;
      return { kind: 'out', title, sub: sac ? 'Sacrifice fly! Runner tags and scores' : sub, sac, catchT: play.t, dist };
    }
    // ground ball / base hit
    if (pd < 42) {
      const total = play.t + throwTime(play.point, BASES.first);
      const runner = 4.35;
      if (total < runner) {
        const dp = this.usesBases && this.bases[0] && this.outs < 2 && total < 3.1;
        return { kind: dp ? 'dp' : 'out', title: dp ? 'DOUBLE PLAY' : 'GROUND OUT', sub: dp ? 'Turned two!' : sub, ground: true, throwTo: BASES.first, dist };
      }
      return { kind: 'hit', bases: 1, title: total < runner + 0.4 ? 'INFIELD SINGLE' : 'SINGLE', sub, throwTo: BASES.second, dist };
    }
    let bases = 1;
    if (sim.fenceHit || pd > 88) bases = play.t > 6.6 && Math.random() < 0.35 ? 3 : 2;
    else if (pd > 60 && play.t > 4.5) bases = 2;
    const title = ['', 'SINGLE', 'DOUBLE', 'TRIPLE'][bases];
    return { kind: 'hit', bases, title, sub, throwTo: bases >= 2 ? BASES.third : BASES.second, dist };
  }

  sampleAt(t, out) {
    const s = this.play.sim.samples;
    const i = Math.min(s.length - 1, Math.floor(t / SIM_DT));
    const j = Math.min(s.length - 1, i + 1);
    const u = t / SIM_DT - i;
    return out.copy(s[i].p).lerp(s[j].p, Math.min(1, Math.max(0, u)));
  }

  updatePlay(dt, lingering = false) {
    const p = this.play;
    if (!p) return;
    p.t += dt;
    const sim = p.sim;
    const fp = p.field;
    const bp = this.ball.position;

    if (p.phase === 'flight') {
      const tEnd = fp ? fp.t : sim.duration;
      this.sampleAt(Math.min(p.t, tEnd), bp);
      if (fp && p.t >= fp.t) {
        p.phase = 'caught';
        p.catchAt = p.t;
        this.sound.mitt();
        if (!lingering && (this.outcome.kind === 'out' || this.outcome.kind === 'dp') && !this.outcome.ground) this.showOutcome(1.2);
      } else if (!fp && p.t >= sim.duration) {
        p.phase = 'done';
        if (!lingering && this.state === 'play') this.showOutcome(this.outcome.kind === 'hr' ? 0.8 : 0.4);
      }
      if (this.outcome.kind === 'hr' && !p.hrShown && p.t >= sim.hr.t) {
        p.hrShown = true;
        this.showOutcome(Math.max(1.0, sim.duration - p.t + 0.8));
      }
      if (this.outcome.kind === 'foul' && !p.foulShown && (p.t > 1.6 || (sim.landing && p.t >= sim.landing.t))) {
        p.foulShown = true;
        this.showOutcome(0.9);
      }
    } else if (p.phase === 'caught') {
      fp.fielder.gloveWorld(bp);
      if (p.t - p.catchAt > 0.45) {
        const to = this.outcome.throwTo;
        if (to && this.outcome.kind !== 'hr') {
          p.phase = 'throw';
          p.throwFrom = bp.clone();
          p.throwTo = to.clone().setY(1.4);
          const d = p.throwFrom.distanceTo(p.throwTo);
          p.throwDur = Math.max(0.35, d / 31);
          p.throwT = 0;
        } else {
          p.phase = 'done';
          if (!lingering && this.state === 'play') this.showOutcome(0.9);
        }
      }
    } else if (p.phase === 'throw') {
      p.throwT += dt;
      const u = Math.min(1, p.throwT / p.throwDur);
      bp.copy(p.throwFrom).lerp(p.throwTo, u);
      bp.y += Math.sin(u * Math.PI) * Math.min(6, p.throwFrom.distanceTo(p.throwTo) * 0.08);
      if (u >= 1) {
        p.phase = 'done';
        this.sound.mitt();
        if (!lingering && this.state === 'play') this.showOutcome(0.9);
      }
    }

    // ball dressing
    this.ball.rotation.x -= 0.5;
    this.ballShadow.visible = true;
    this.ballShadow.position.set(bp.x, 0.04, bp.z);
    this.ballShadow.scale.setScalar(0.35 + Math.min(1.5, bp.y * 0.04));
    const pos = this.trailGeo.attributes.position;
    for (let i = this.trailN - 1; i > 0; i--) pos.setXYZ(i, pos.getX(i - 1), pos.getY(i - 1), pos.getZ(i - 1));
    pos.setXYZ(0, bp.x, bp.y, bp.z);
    pos.needsUpdate = true;

    this.followCamera(dt, bp);
  }

  // ---------------------------------------------------------------- results
  showOutcome(hold) {
    if (this.state === 'result') return;
    const o = this.outcome;
    this.ui.showBanner(o.title, o.sub, o.gold);
    // in pitcher mode the crowd is on your side, so outs get the cheers
    const pitching = this.pitchingNow;
    if (o.kind === 'hr') {
      if (pitching) this.sound.groan();
      else {
        this.stadium.cheer(1);
        this.sound.cheer(1, 4);
      }
      this.sound.call('Home run!');
    } else if (o.kind === 'hit') {
      if (pitching) this.sound.groan();
      else {
        this.sound.cheer(0.6, 2.5);
        this.stadium.cheer(0.4);
      }
    } else if (o.kind === 'out' || o.kind === 'dp') {
      if (pitching) {
        this.sound.cheer(0.6, 2.5);
        this.stadium.cheer(0.4);
      } else this.sound.groan();
    }
    this.toState('result', hold + 1.4);
  }

  resolvePitch(kind) {
    // called strike, swinging strike, or ball
    this.outcome = null;
    if (this.mode === 'mp' && this.mpBatting) this.mpSendTake(kind);
    if (this.mode === 'derby' || this.mode === 'practice') {
      if (kind === 'swinging') {
        this.outcome = { kind: 'k', title: 'MISS', sub: this.mode === 'derby' ? 'That counts as an out' : '' };
      } else {
        this.outcome = { kind: 'take', title: isStrike(this.flight.target) ? 'STRIKE' : 'BALL', sub: '' };
      }
      this.ui.showBanner(this.outcome.title, this.outcome.sub);
      this.toState('result', 1.4);
      return;
    }
    if (kind === 'ball') {
      this.balls++;
      if (this.balls >= 4) {
        this.outcome = { kind: 'walk', title: 'WALK', sub: 'Take your base' };
        this.outcome.plan = this.planAdvance(this.outcome);
        this.runners.play(this.outcome.plan.moves, 0.3);
        this.batterHideAt = this.clock + 0.3;
      }
      else this.outcome = { kind: 'ballOnly', title: 'BALL', sub: `${this.balls}-${this.strikes}` };
      this.sound.call(this.balls >= 4 ? 'Ball four' : 'Ball');
    } else {
      this.strikes++;
      if (this.strikes >= 3) {
        this.outcome = { kind: 'k', title: 'STRIKEOUT', sub: kind === 'called' ? 'Caught looking' : 'Swinging' };
        this.sound.call('Strike three!');
        if (this.pitchingNow) {
          this.sound.cheer(0.8, 3);
          this.stadium.cheer(0.6);
          this.stats.k++;
        } else this.sound.groan();
      } else {
        this.outcome = { kind: 'strikeOnly', title: 'STRIKE', sub: `${this.balls}-${this.strikes}` };
        this.sound.call('Strike!');
      }
    }
    this.ui.showBanner(this.outcome.title, this.outcome.sub);
    this.ui.updateBoard(this);
    this.toState('result', 1.3);
  }

  /**
   * Work out where every runner ends up for an outcome, using the current base/out state.
   * Returns { bases, runs, outs, moves } where moves drive the runner animation.
   * from/to: 0 = batter at home, 1-3 = bases, 4 = scored.
   */
  planAdvance(o) {
    const b = this.bases;
    const nb = [0, 0, 0];
    const moves = [];
    let runs = 0;
    let outs = 0;
    const move = (i, to, out = false) => {
      moves.push({ from: i + 1, to: Math.min(4, to), out });
      if (out) return;
      if (to >= 4) runs++;
      else nb[to - 1] = 1;
    };
    const stay = (i) => (nb[i] = 1);
    const batterTo = (to, out = false) => {
      moves.push({ from: 0, to, out });
      if (out) return;
      if (to >= 4) runs++;
      else nb[to - 1] = 1;
    };

    switch (o.kind) {
      case 'hit':
      case 'hr': {
        const n = o.bases;
        for (let i = 2; i >= 0; i--) {
          if (!b[i]) continue;
          // runner on 2nd scores on a single; everyone else moves up n bases
          move(i, i + 1 + (n === 1 && i === 1 ? 2 : n));
        }
        batterTo(n);
        break;
      }
      case 'walk': {
        const forced = [true, !!b[0], !!(b[0] && b[1])];
        for (let i = 2; i >= 0; i--) {
          if (!b[i]) continue;
          if (forced[i]) move(i, i + 2);
          else stay(i);
        }
        batterTo(1);
        break;
      }
      case 'out': {
        outs = 1;
        const inningOver = this.outs + outs >= 3;
        for (let i = 2; i >= 0; i--) {
          if (!b[i]) continue;
          if (!inningOver && o.sac && i === 2) move(i, 4);
          else if (!inningOver && o.ground) move(i, i + 2);
          else stay(i);
        }
        batterTo(1, true);
        break;
      }
      case 'dp': {
        outs = 2;
        const inningOver = this.outs + outs >= 3;
        for (let i = 2; i >= 0; i--) {
          if (!b[i]) continue;
          if (i === 0) move(0, 2, true);
          else if (!inningOver) move(i, i + 2);
          else stay(i);
        }
        batterTo(1, true);
        break;
      }
      case 'k':
        outs = 1;
        for (let i = 0; i < 3; i++) if (b[i]) stay(i);
        break;
      default:
        for (let i = 0; i < 3; i++) if (b[i]) stay(i);
    }
    return { bases: nb, runs, outs, moves };
  }

  afterResult() {
    const o = this.outcome;
    this.ui.hideBanner();
    this.trail.visible = false;
    this.ball.visible = false;
    this.play = null;
    if (this.mode === 'mp') return this.mpAfterResult(o);
    if (this.mode === 'derby' || this.mode === 'practice') {
      if (o) {
        if (o.kind === 'hr') {
          this.hrCount++;
          this.longest = Math.max(this.longest, o.dist);
          this.totalDist += o.dist;
        } else if (o.kind !== 'take') this.derbyOuts++;
      }
      this.ui.updateBoard(this);
      if (this.mode === 'derby' && this.derbyOuts >= 10) return this.endGame();
      this.resetField();
      return this.toState('ready', 0.8);
    }

    // clutch
    let paOver = false;
    let runs = 0;
    if (!o || o.kind === 'ballOnly' || o.kind === 'strikeOnly') {
      /* count already updated */
    } else if (o.kind === 'foul') {
      if (this.strikes < 2) this.strikes++;
    } else {
      const plan = o.plan || this.planAdvance(o);
      this.bases = plan.bases;
      this.outs += plan.outs;
      runs = plan.runs;
      if (o.kind === 'hit' || o.kind === 'hr') this.stats.hits++;
      if (o.kind === 'hr') this.stats.hr++;
      paOver = true;
    }
    this.home += runs;
    if (paOver) {
      this.balls = 0;
      this.strikes = 0;
      this.stats.pa++;
    }
    if (runs > 0) {
      this.ui.toast(runs === 1 ? '1 RUN SCORES' : `${runs} RUNS SCORE`);
    }
    this.ui.updateBoard(this);
    if (this.mode === 'pitcher') {
      // CPU ties or takes the lead = blown save; three outs = save
      if (this.home >= this.away) return this.endGame(false);
      if (this.outs >= 3) return this.endGame(true);
    } else {
      if (this.home > this.away) return this.endGame(true);
      if (this.outs >= 3) return this.endGame(false);
    }
    this.resetField();
    this.toState('ready', paOver ? 1.2 : 0.6);
  }

  // new batter steps in, runners return to their (new) bases
  resetField() {
    this.batter.group.visible = true;
    this.batterHideAt = 0;
    this.batter.resetSwing();
    this.runners.layout(this.usesBases ? this.bases : [0, 0, 0]);
  }

  endGame(won) {
    this.stop();
    let stars = 0;
    if (this.mode === 'clutch' && won) {
      const used = this.outs - this.startOuts;
      stars = Math.max(1, 3 - used);
    } else if (this.mode === 'pitcher' && won) {
      const allowed = this.home - this.startHome;
      stars = allowed === 0 ? 3 : allowed === 1 ? 2 : 1;
    }
    if (won) {
      this.sound.cheer(1, 5);
      this.stadium.cheer(1.2);
    }
    this.ui.showEnd(this, won, stars);
  }

  // ---------------------------------------------------------------- camera
  setBattingCamera(snap = false) {
    if (this.pitchingNow && this.state !== 'idle') return this.setPitcherCamera(snap);
    const aspect = this.camera.aspect || 1.6;
    const z = aspect < 1 ? 2.75 : 3.3;
    this.camPos.set(0.22, 1.52, z);
    this.camLook.set(0, 1.08, -18.44);
    this.camFov = 45;
    if (snap) {
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
      this._look = this.camLook.clone();
    } else {
      this.camera.position.lerp(this.camPos, 0.2);
      this._look.lerp(this.camLook, 0.2);
      this.camera.lookAt(this._look);
    }
  }

  followCamera(dt, bp) {
    const k = 1 - Math.exp(-dt * 3);
    const d = Math.hypot(bp.x, bp.z);
    const want = new THREE.Vector3(bp.x * 0.12, 5 + Math.min(14, d * 0.12), 11 + Math.min(10, d * 0.08));
    this.camera.position.lerp(want, k);
    this._look.lerp(bp, 1 - Math.exp(-dt * 6));
    this.camera.lookAt(this._look);
    this.camFov += (THREE.MathUtils.clamp(62 - d * 0.28, 30, 62) - this.camFov) * k;
  }
}

installPitcherMode(Game);
installMultiplayer(Game);
