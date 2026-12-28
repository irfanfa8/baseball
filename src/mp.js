import * as THREE from 'three';
import { DIFFICULTY } from './constants.js';
import { PITCH_TYPES } from './pitch.js';

/*
 * Online head-to-head, 3 innings.
 * Player 1 (host) is the home team and bats in the bottom half; player 2 (guest) bats in the top.
 * Each half, the batting player's browser is authoritative for every pitch result (take, miss or
 * batted ball) so swing timing is judged locally with no lag. The pitching player's browser sends
 * the pitch (type, final target, speed) and replays the result it gets back. Both sides then run the
 * same deterministic count / runner / score logic.
 *
 * Messages: pitch {type, target, boost, kmh} · swing {aim} · result {kind, ...} · bye
 */
export const MP_INNINGS = 3;
const MP_DIFF = DIFFICULTY.pro; // same settings for both players
const v3 = (o) => new THREE.Vector3(o.x, o.y, o.z);
const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) || n % 10 > 3 ? 0 : n % 10]);

function packOutcome(o) {
  return JSON.parse(JSON.stringify(o));
}
function unpackOutcome(o) {
  const out = { ...o };
  if (o.throwTo) out.throwTo = v3(o.throwTo);
  return out;
}

export function installMultiplayer(Game) {
  const P = Game.prototype;

  Object.defineProperty(P, 'mpBatting', {
    get() {
      return this.mode === 'mp' && this.mp.top !== this.mp.isHost;
    },
  });

  P.startMultiplayer = function (net) {
    this.mp = { net, isHost: net.isHost, inning: 1, top: true, score: { host: 0, guest: 0 }, pendingPitch: null, pendingResult: null, over: false };
    this.diff = MP_DIFF;
    this.bases = [0, 0, 0];
    this.outs = 0;
    this.balls = 0;
    this.strikes = 0;
    this.stats = { hits: 0, hr: 0, pa: 0, k: 0 };
    this.mpSetupHalf();
  };

  P.mpSetupHalf = function () {
    const batting = this.mpBatting;
    this.catcher.group.visible = !batting;
    this.pci.scale.setScalar(batting ? this.diff.pciR : 0.075);
    this.pciRing.material.color.set(batting ? '#ffd23f' : '#48dbfb');
    this.ui.setActionLabel(batting ? 'SWING' : 'THROW');
    this.mp.pendingResult = null;
    const half = `${this.mp.top ? 'TOP' : 'BOTTOM'} ${ordinal(this.mp.inning)}`;
    this.ui.showBanner(half, batting ? 'You are batting' : 'You are pitching');
  };

  // batter waits for the opponent's pitch (aiming is allowed meanwhile)
  P.mpBeginBatTurn = function () {
    this.swung = false;
    this.evaluated = false;
    this.contactMade = false;
    this.play = null;
    this.outcome = null;
    this.batter.resetSwing();
    this.pciRing.material.color.set('#ffd23f');
    this.fielders.forEach((f) => f.reset());
    this.ui.hideBanner();
    this.ui.hidePitchInfo();
    this.input.enabled = true;
    this.ui.setPitcherHint('Opponent is choosing a pitch…');
    this.toState('waitPitch');
  };

  P.mpStartRemotePitch = function (msg) {
    this.mp.pendingPitch = null;
    this.nextPitch = { type: msg.type, target: v3(msg.target) };
    this.speedBoost = msg.boost;
    this.mpKmh = msg.kmh;
    this.ui.setPitcherHint('');
    this.pitcher.startPitch();
    this.toState('windup');
  };

  // pitcher side: called from throwPitch()
  P.mpSendPitch = function () {
    const { type, target } = this.nextPitch;
    this.mpKmh = Math.round(PITCH_TYPES[type].kmh * (0.97 + Math.random() * 0.05) * this.speedBoost);
    this.mp.pendingResult = null;
    this.mp.net.send({ t: 'pitch', type, target: { x: target.x, y: target.y, z: 0 }, boost: this.speedBoost, kmh: this.mpKmh });
    this.ui.setPitcherHint('');
  };

  // pitcher side: the ball flies to the catcher, then we wait for the batter's result
  P.mpPitcherUpdate = function () {
    const f = this.flight;
    const s = (this.clock - this.releaseClock) / f.duration;
    const pos = f.positionAt(Math.min(s, 1 + 1.0 / Math.max(0.1, f.endVel.length())), this.ball.position);
    this.ball.rotation.x += 0.6;
    this.ball.visible = pos.z < 0.6;
    this.ballShadow.visible = true;
    this.ballShadow.position.set(pos.x, 0.04, pos.z);
    this.ballShadow.scale.setScalar(0.25);
    this.updatePitchTrail();
    if (s >= 1 && !this.caught && pos.z >= 0.55) {
      this.caught = true;
      this.sound.mitt();
    }
    if (s < 1) this.caught = false;
    if (s >= 1 && this.mp.pendingResult) this.mpApplyResult(this.mp.pendingResult);
    else if (s >= 1.4 && !this.mp.pendingResult) this.ui.setPitcherHint('Waiting for batter…');
  };

  P.mpApplyResult = function (msg) {
    this.mp.pendingResult = null;
    this.ui.setPitcherHint('');
    this.input.enabled = false;
    this.ui.showPitchInfo(this.flight.info.name, this.flight.kmh);
    if (msg.kind === 'play') {
      this.hitInfo = msg.hitInfo;
      this.contactMade = true;
      this.sound.crack(msg.hitInfo.power);
      this.startPlay(v3(msg.start), v3(msg.vel), unpackOutcome(msg.outcome));
      // cut to the broadcast camera behind home plate for the batted ball
      this.camera.position.set(0, 4, 9);
      this._look.set(msg.start.x, msg.start.y, -2);
    } else {
      if (msg.kind === 'swinging') this.ui.flashTiming('SWING & MISS!', '#2ecc71');
      this.resolvePitch(msg.kind);
    }
  };

  // batter side hooks
  P.mpSendSwing = function () {
    this.mp.net.send({ t: 'swing', aim: { x: this.input.aim.x, y: this.input.aim.y } });
  };
  P.mpSendTake = function (kind) {
    this.mp.net.send({ t: 'result', kind });
  };
  P.mpSendPlay = function (start, vel, outcome) {
    this.mp.net.send({
      t: 'result',
      kind: 'play',
      start: { x: start.x, y: start.y, z: start.z },
      vel: { x: vel.x, y: vel.y, z: vel.z },
      hitInfo: { ...this.hitInfo },
      outcome: packOutcome(outcome),
    });
  };

  P.mpOnMessage = function (msg) {
    if (this.mode !== 'mp' || this.mp.over) return;
    switch (msg.t) {
      case 'pitch':
        if (this.mpBatting) this.mp.pendingPitch = msg;
        break;
      case 'swing':
        if (!this.mpBatting) {
          this.batter.setAim(msg.aim.x, msg.aim.y);
          this.batter.swing();
          this.sound.whoosh();
        }
        break;
      case 'result':
        if (!this.mpBatting) this.mp.pendingResult = msg;
        break;
      case 'bye':
        this.mpDisconnected();
        break;
      default:
        break;
    }
  };

  P.mpAfterResult = function (o) {
    let paOver = false;
    let runs = 0;
    if (!o || o.kind === 'ballOnly' || o.kind === 'strikeOnly') {
      /* count already updated in resolvePitch */
    } else if (o.kind === 'foul') {
      if (this.strikes < 2) this.strikes++;
    } else {
      const plan = o.plan || this.planAdvance(o);
      this.bases = plan.bases;
      this.outs += plan.outs;
      runs = plan.runs;
      if (this.mpBatting && (o.kind === 'hit' || o.kind === 'hr')) this.stats.hits++;
      if (this.mpBatting && o.kind === 'hr') this.stats.hr++;
      paOver = true;
    }
    const mp = this.mp;
    mp.score[mp.top ? 'guest' : 'host'] += runs;
    if (paOver) {
      this.balls = 0;
      this.strikes = 0;
    }
    if (runs > 0) this.ui.toast(runs === 1 ? '1 RUN SCORES' : `${runs} RUNS SCORE`);
    this.ui.updateBoard(this);
    const { host, guest } = mp.score;
    // walk-off in the bottom of the last (or an extra) inning
    if (!mp.top && mp.inning >= MP_INNINGS && host > guest) return this.mpEnd();
    if (this.outs >= 3) return this.mpEndHalf();
    this.resetField();
    this.toState('ready', paOver ? 1.2 : 0.6);
  };

  P.mpEndHalf = function () {
    const mp = this.mp;
    const { host, guest } = mp.score;
    // home team doesn't bat in the last inning if already ahead
    if (mp.top && mp.inning >= MP_INNINGS && host > guest) return this.mpEnd();
    if (!mp.top && mp.inning >= MP_INNINGS && host !== guest) return this.mpEnd();
    if (!mp.top) mp.inning++; // tied after 3: extra innings
    mp.top = !mp.top;
    this.bases = [0, 0, 0];
    this.outs = 0;
    this.balls = 0;
    this.strikes = 0;
    this.mpSetupHalf();
    this.resetField();
    this.ui.updateBoard(this);
    this.toState('ready', 2.6);
  };

  P.mpEnd = function () {
    const mp = this.mp;
    mp.over = true;
    const me = mp.isHost ? mp.score.host : mp.score.guest;
    const opp = mp.isHost ? mp.score.guest : mp.score.host;
    const won = me > opp;
    this.stop();
    if (won) {
      this.sound.cheer(1, 5);
      this.stadium.cheer(1.2);
    } else this.sound.groan();
    this.ui.showMpEnd(won ? 'YOU WIN!' : 'YOU LOSE', `Final: P1 ${mp.score.host} - ${mp.score.guest} P2\nYour hits: ${this.stats.hits}  •  Home runs: ${this.stats.hr}`, true);
  };

  P.mpDisconnected = function () {
    if (this.mode !== 'mp' || !this.mp || this.mp.over) return;
    this.mp.over = true;
    this.stop();
    this.ui.showMpEnd('OPPONENT LEFT', 'The connection to the other player was lost.', false);
  };
}
