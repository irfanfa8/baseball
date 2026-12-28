import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { MOUND_Z, MOUND_HEIGHT, CONTACT_DELAY } from './constants.js';

const V = () => new THREE.Vector3();
const _a = V(), _b = V(), _c = V(), _d = V(), _e = V();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

export async function loadModels(onProgress) {
  const loader = new GLTFLoader();
  const player = await loader.loadAsync('models/baseball-player.glb', (e) => {
    if (e.total) onProgress?.(e.loaded / e.total);
  });
  return { player };
}

// Generic (Mixamo-style) bone names used by the pose code -> bone names in baseball-player.glb
const BONE_MAP = {
  Hips: 'Hips', Spine: 'Spine', Spine1: 'Chest', Spine2: 'Chest', Neck: 'Neck', Head: 'Head',
  LeftArm: 'UpperArm_L', LeftForeArm: 'LowerArm_L', LeftHand: 'Hand_L',
  RightArm: 'UpperArm_R', RightForeArm: 'LowerArm_R', RightHand: 'Hand_R',
  LeftUpLeg: 'UpperLeg_L', LeftLeg: 'LowerLeg_L', LeftFoot: 'Foot_L',
  RightUpLeg: 'UpperLeg_R', RightLeg: 'LowerLeg_R', RightFoot: 'Foot_R',
};

function findBone(root, name) {
  const target = BONE_MAP[name] || name;
  let found = null;
  root.traverse((o) => {
    if (!found && o.isBone && o.name === target) found = o;
  });
  return found;
}

// Kit colours by material name of baseball-player.glb
export const AWAY_KIT = { Kit_Navy: '#a3221b', Cap_Navy: '#a3221b', Sock_Navy: '#7d1a14', Kit_Grey: '#e8e4da' };
export const HOME_KIT = null;

function prepModel(gltf, height, tint, yaw = 0) {
  const inner = SkeletonUtils.clone(gltf.scene);
  inner.rotation.y = yaw;
  const model = new THREE.Group();
  model.add(inner);
  model.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = false;
      o.frustumCulled = false;
      // the model ships with a bat in its hand; the batter uses its own IK-driven bat instead
      if (o.material.name === 'Bat_Wood') o.visible = false;
      if (tint && tint[o.material.name]) {
        o.material = o.material.clone();
        o.material.color = new THREE.Color(tint[o.material.name]);
      }
    }
  });
  // normalize height (model is authored in metres, standing on y = 0)
  model.updateMatrixWorld(true);
  const box = new THREE.Box3();
  model.traverse((o) => {
    if (o.isMesh && o.visible) box.expandByObject(o);
  });
  const h = box.max.y - box.min.y;
  if (h > 0.5) model.scale.multiplyScalar(height / h);
  const mixer = new THREE.AnimationMixer(inner);
  const clips = {};
  for (const c of gltf.animations) clips[c.name.toLowerCase()] = c;
  return { model, mixer, clips };
}

function rotateBoneWorld(bone, axisWorld, angle) {
  bone.parent.getWorldQuaternion(_q1);
  _q2.setFromAxisAngle(axisWorld, angle);
  // local' = parentInv * delta * parent * local
  _q3.copy(_q1).invert().multiply(_q2).multiply(_q1);
  bone.quaternion.premultiply(_q3);
  bone.updateMatrixWorld(true);
}

// Rotate `bone` so the direction toward `childPos` points at `target` (world space)
function aimBone(bone, childPos, target) {
  const p = bone.getWorldPosition(_a);
  const cur = _b.copy(childPos).sub(p).normalize();
  const des = _c.copy(target).sub(p).normalize();
  _q2.setFromUnitVectors(cur, des);
  bone.getWorldQuaternion(_q3);
  _q3.premultiply(_q2);
  bone.parent.getWorldQuaternion(_q1).invert();
  bone.quaternion.copy(_q1.multiply(_q3));
  bone.updateMatrixWorld(true);
}

// Simple analytic two-bone IK
function solveLimb(upper, lower, end, target, pole) {
  const A = upper.getWorldPosition(V());
  const B = lower.getWorldPosition(V());
  const C = end.getWorldPosition(V());
  const l1 = A.distanceTo(B), l2 = B.distanceTo(C);
  const toT = V().subVectors(target, A);
  const d = THREE.MathUtils.clamp(toT.length(), Math.abs(l1 - l2) + 0.01, l1 + l2 - 0.002);
  const dir = toT.normalize();
  const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const pd = V().subVectors(pole, A);
  pd.sub(_d.copy(dir).multiplyScalar(pd.dot(dir))).normalize();
  const elbow = V().copy(A).addScaledVector(dir, x).addScaledVector(pd, h);
  aimBone(upper, B, elbow);
  const C2 = end.getWorldPosition(V());
  aimBone(lower, C2, V().copy(A).addScaledVector(dir, d));
}

function makeBat() {
  // Lathe profile: knob at y=0, barrel end at y=0.86
  const pts = [
    [0.0, 0.0], [0.03, 0.0], [0.032, 0.012], [0.016, 0.03], [0.0135, 0.1], [0.0145, 0.3],
    [0.02, 0.45], [0.029, 0.6], [0.033, 0.72], [0.034, 0.84], [0.028, 0.86], [0.0, 0.862],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(pts, 20);
  const mat = new THREE.MeshStandardMaterial({ color: '#c8925a', roughness: 0.45, metalness: 0.05 });
  const bat = new THREE.Mesh(geo, mat);
  bat.castShadow = true;
  const tape = new THREE.Mesh(new THREE.CylinderGeometry(0.0155, 0.015, 0.2, 16), new THREE.MeshStandardMaterial({ color: '#111' }));
  tape.position.y = 0.13;
  bat.add(tape);
  return bat;
}

function makeGlove() {
  const g = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 10), new THREE.MeshStandardMaterial({ color: '#7a3d12', roughness: 0.8 }));
  g.scale.set(1, 1.2, 0.6);
  g.castShadow = true;
  return g;
}

const ease = (t) => t * t * (3 - 2 * t);

// ---------------------------------------------------------------------------
// Batter (right-handed). Group faces +X (toward the plate), left shoulder to the pitcher.
// Local frame: +Z = toward plate, +X = toward pitcher, -X = toward catcher.
// ---------------------------------------------------------------------------
export class Batter {
  constructor(gltf) {
    const { model, mixer, clips } = prepModel(gltf, 1.86, HOME_KIT);
    this.group = new THREE.Group();
    this.group.position.set(-0.82, 0, 0.05);
    this.group.rotation.y = Math.PI / 2;
    this.model = model;
    this.model.position.y = -0.07; // slight knee bend
    this.group.add(model);
    this.mixer = mixer;
    const idle = mixer.clipAction(clips.idle);
    idle.play();

    this.bones = {};
    for (const n of ['Hips', 'Spine', 'Spine1', 'Spine2', 'Head', 'Neck', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot'])
      this.bones[n] = findBone(model, n);

    this.bat = makeBat();
    this.batRoot = new THREE.Group();
    this.batRoot.add(this.bat);
    this.group.add(this.batRoot);

    // swing state
    this.swingT = -1;
    this.contactPose = null;
    this.handsPos = V();
    this.batDir = V();
    this.yaw = 0;
    this.setAim(0, 0.8);
  }

  toLocal(world) {
    this.group.updateMatrixWorld(true);
    return this.group.worldToLocal(world.clone());
  }

  setAim(x, y) {
    this.aim = new THREE.Vector3(x, y, 0);
  }

  swing() {
    // contact pose is computed from the current aim point so the barrel meets the circle
    const aimL = this.toLocal(this.aim);
    const dy = THREE.MathUtils.clamp(-0.12 + (this.aim.y - 0.85) * 0.9, -0.62, 0.12);
    const dir = new THREE.Vector3(0.18, dy, 1).normalize();
    const hands = aimL.clone().addScaledVector(dir, -0.7);
    hands.y = Math.max(hands.y, 0.72);
    dir.subVectors(aimL, hands).normalize();
    this.contactPose = { hands, dir };
    this.swingT = 0;
  }

  get swinging() {
    return this.swingT >= 0;
  }

  resetSwing() {
    this.swingT = -1;
  }

  // keyframes in batter-local space
  poseAt(t) {
    const stance = { h: new THREE.Vector3(-0.16, 1.32, 0.2), d: new THREE.Vector3(-0.38, 0.86, -0.3).normalize(), yaw: -0.25 };
    if (t < 0) return stance;
    const cp = this.contactPose;
    const load = { h: new THREE.Vector3(-0.24, 1.3, 0.16), d: new THREE.Vector3(-0.62, 0.68, -0.35).normalize(), yaw: -0.4 };
    const lag = { h: new THREE.Vector3(-0.02, (cp.hands.y + 1.2) / 2, 0.3), d: new THREE.Vector3(-0.9, 0.2, 0.35).normalize(), yaw: 0.1 };
    const contact = { h: cp.hands, d: cp.dir, yaw: 0.65 };
    const follow = { h: new THREE.Vector3(0.28, 1.25, 0.25), d: new THREE.Vector3(0.75, 0.25, 0.2).normalize(), yaw: 1.2 };
    const finish = { h: new THREE.Vector3(0.12, 1.42, -0.05), d: new THREE.Vector3(-0.35, 0.35, -0.85).normalize(), yaw: 1.45 };
    const keys = [
      [0, stance],
      [0.06, load],
      [CONTACT_DELAY - 0.035, lag],
      [CONTACT_DELAY, contact],
      [CONTACT_DELAY + 0.07, follow],
      [CONTACT_DELAY + 0.2, finish],
      [1.0, finish],
      [1.45, stance],
    ];
    if (t >= keys[keys.length - 1][0]) return stance;
    let i = 0;
    while (t > keys[i + 1][0]) i++;
    const [t0, k0] = keys[i], [t1, k1] = keys[i + 1];
    let u = (t - t0) / (t1 - t0);
    if (i >= 5) u = ease(u);
    const q0 = new THREE.Quaternion().setFromUnitVectors(UP, k0.d);
    const q1 = new THREE.Quaternion().setFromUnitVectors(UP, k1.d);
    const d = UP.clone().applyQuaternion(q0.slerp(q1, u));
    return { h: k0.h.clone().lerp(k1.h, u), d, yaw: k0.yaw + (k1.yaw - k0.yaw) * u };
  }

  update(dt) {
    this.mixer.update(dt);
    if (this.swingT >= 0) {
      this.swingT += dt;
      if (this.swingT > 1.45) this.swingT = -1;
    }
    const pose = this.poseAt(this.swingT);
    this.handsPos.copy(pose.h);
    this.batDir.copy(pose.d);

    // bat transform (local)
    this.batRoot.position.copy(pose.h).addScaledVector(pose.d, -0.05);
    this.batRoot.quaternion.setFromUnitVectors(UP, pose.d);

    const b = this.bones;
    this.group.updateMatrixWorld(true);
    const up = UP;
    // hips + torso twist and lean
    rotateBoneWorld(b.Hips, up, pose.yaw * 0.35);
    rotateBoneWorld(b.Spine, up, pose.yaw * 0.35);
    rotateBoneWorld(b.Spine1, up, pose.yaw * 0.3);
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(this.group.quaternion);
    const side = new THREE.Vector3(1, 0, 0).applyQuaternion(this.group.quaternion);
    rotateBoneWorld(b.Spine, side, 0.22);
    // keep the head looking at the pitcher
    b.Head.updateMatrixWorld(true);
    rotateBoneWorld(b.Head, up, 1.05 - pose.yaw * 0.9);

    // legs: athletic stance
    this.model.updateMatrixWorld(true);
    const lf = this.group.localToWorld(new THREE.Vector3(0.42, 0.09, 0.02));
    const rf = this.group.localToWorld(new THREE.Vector3(-0.42, 0.09, 0.0));
    const kneeL = this.group.localToWorld(new THREE.Vector3(0.6, 0.5, 1.2));
    const kneeR = this.group.localToWorld(new THREE.Vector3(-0.6, 0.5, 1.2));
    solveLimb(b.LeftUpLeg, b.LeftLeg, b.LeftFoot, lf, kneeL);
    solveLimb(b.RightUpLeg, b.RightLeg, b.RightFoot, rf, kneeR);

    // hands on the bat: left hand low (near knob), right hand above
    const leftGrip = this.group.localToWorld(pose.h.clone().addScaledVector(pose.d, 0.02));
    const rightGrip = this.group.localToWorld(pose.h.clone().addScaledVector(pose.d, 0.11));
    const elbowPoleL = this.group.localToWorld(new THREE.Vector3(0.5, 0.4, 0.2));
    const elbowPoleR = this.group.localToWorld(new THREE.Vector3(-0.6, 0.5, -0.1));
    solveLimb(b.LeftArm, b.LeftForeArm, b.LeftHand, leftGrip, elbowPoleL);
    solveLimb(b.RightArm, b.RightForeArm, b.RightHand, rightGrip, elbowPoleR);
  }

  // world position of the bat sweet spot
  sweetSpot(out = V()) {
    this.bat.updateMatrixWorld(true);
    return this.bat.localToWorld(out.set(0, 0.72, 0));
  }
}

// ---------------------------------------------------------------------------
// Pitcher. Faces +Z (toward home). Model right hand = -X side.
// ---------------------------------------------------------------------------
export class Pitcher {
  constructor(gltf) {
    const { model, mixer, clips } = prepModel(gltf, 1.9, AWAY_KIT);
    this.group = new THREE.Group();
    this.group.position.set(0, MOUND_HEIGHT, MOUND_Z - 0.1);
    this.facing = 0;
    this.model = model;
    this.group.add(model);
    this.mixer = mixer;
    this.idle = mixer.clipAction(clips.idle);
    this.idle.play();
    this.bones = {};
    for (const n of ['Hips', 'Spine', 'Spine1', 'Spine2', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot'])
      this.bones[n] = findBone(model, n);
    this.glove = makeGlove();
    this.group.add(this.glove);
    this.t = -1;
    this.duration = 1.25;
    this.releaseTime = 0.95;
  }

  startPitch() {
    this.t = 0;
  }

  get pitching() {
    return this.t >= 0;
  }

  poseAt(t) {
    // returns throwing hand, glove hand (local), body yaw, lean, left knee lift
    const set = { r: V().set(-0.05, 1.25, 0.32), l: V().set(0.05, 1.25, 0.34), yaw: 0, lean: 0, lift: 0 };
    if (t < 0) return set;
    const keys = [
      [0, set],
      [0.3, set],
      [0.6, { r: V().set(-0.05, 1.3, 0.22), l: V().set(0.08, 1.3, 0.26), yaw: -1.2, lean: -0.05, lift: 1 }],
      [0.8, { r: V().set(-0.55, 1.45, -0.6), l: V().set(0.45, 1.35, 0.45), yaw: -0.9, lean: 0.0, lift: 0.4 }],
      [this.releaseTime, { r: V().set(-0.3, 1.75, 0.75), l: V().set(0.3, 1.0, 0.15), yaw: 0.25, lean: 0.35, lift: 0 }],
      [1.08, { r: V().set(0.25, 0.75, 0.55), l: V().set(0.3, 0.95, -0.05), yaw: 0.45, lean: 0.55, lift: 0 }],
      [this.duration, { r: V().set(0.15, 0.95, 0.4), l: V().set(0.3, 1.05, 0.1), yaw: 0.25, lean: 0.35, lift: 0 }],
      [this.duration + 0.6, set],
    ];
    if (t >= keys[keys.length - 1][0]) return set;
    let i = 0;
    while (t > keys[i + 1][0]) i++;
    const [t0, k0] = keys[i], [t1, k1] = keys[i + 1];
    const u = ease((t - t0) / (t1 - t0));
    return {
      r: k0.r.clone().lerp(k1.r, u),
      l: k0.l.clone().lerp(k1.l, u),
      yaw: k0.yaw + (k1.yaw - k0.yaw) * u,
      lean: k0.lean + (k1.lean - k0.lean) * u,
      lift: k0.lift + (k1.lift - k0.lift) * u,
    };
  }

  update(dt) {
    this.mixer.update(dt);
    if (this.t >= 0) {
      this.t += dt;
      if (this.t > this.duration + 0.6) this.t = -1;
    }
    const p = this.poseAt(this.t);
    const b = this.bones;
    this.group.updateMatrixWorld(true);
    rotateBoneWorld(b.Hips, UP, p.yaw * 0.5);
    rotateBoneWorld(b.Spine, UP, p.yaw * 0.4);
    rotateBoneWorld(b.Spine1, new THREE.Vector3(1, 0, 0), p.lean);

    this.model.updateMatrixWorld(true);
    // legs: left leg lifts during windup, then strides toward home
    const stride = this.t > 0.8 ? Math.min(1, (this.t - 0.8) / 0.15) : 0;
    const lf = this.group.localToWorld(V().set(0.12 + p.lift * 0.05, 0.09 + p.lift * 0.55, 0.1 + p.lift * 0.15 + stride * 0.75));
    const rf = this.group.localToWorld(V().set(-0.15, 0.09, -0.05));
    solveLimb(b.LeftUpLeg, b.LeftLeg, b.LeftFoot, lf, this.group.localToWorld(V().set(0.3, 0.6, 1.5)));
    solveLimb(b.RightUpLeg, b.RightLeg, b.RightFoot, rf, this.group.localToWorld(V().set(-0.3, 0.6, 1.5)));

    const rT = this.group.localToWorld(p.r.clone());
    const lT = this.group.localToWorld(p.l.clone());
    solveLimb(b.RightArm, b.RightForeArm, b.RightHand, rT, this.group.localToWorld(V().set(-1, 0.6, -0.5)));
    solveLimb(b.LeftArm, b.LeftForeArm, b.LeftHand, lT, this.group.localToWorld(V().set(1, 0.6, -0.3)));

    // glove follows the left hand
    const lh = b.LeftHand.getWorldPosition(V());
    this.glove.position.copy(this.group.worldToLocal(lh));
  }

  handWorld(out = V()) {
    return this.bones.RightHand.getWorldPosition(out);
  }
}

// ---------------------------------------------------------------------------
// Fielders
// ---------------------------------------------------------------------------
export class Fielder {
  constructor(gltf, name, x, z, speed) {
    const { model, mixer, clips } = prepModel(gltf, 1.85, AWAY_KIT);
    this.name = name;
    this.home = new THREE.Vector3(x, 0, z);
    this.group = new THREE.Group();
    this.group.position.copy(this.home);
    this.group.add(model);
    this.model = model;
    this.mixer = mixer;
    this.idle = mixer.clipAction(clips.idle);
    this.run = mixer.clipAction(clips.run);
    this.idle.play();
    this.run.play();
    this.run.setEffectiveWeight(0);
    this.speed = speed;
    this.target = null;
    this.lookAtPoint = new THREE.Vector3(0, 0, 0);
    this.hand = findBone(model, 'LeftHand');
    this.glove = makeGlove();
    model.updateMatrixWorld(true);
    const ws = this.hand.getWorldScale(V());
    this.glove.scale.set(1.2 / ws.x, 1.44 / ws.y, 0.72 / ws.z);
    this.hand.add(this.glove);
    this.runW = 0;
    this.faceTo(this.lookAtPoint, 1);
  }

  faceTo(p, k) {
    const dx = p.x - this.group.position.x, dz = p.z - this.group.position.z;
    if (dx * dx + dz * dz < 1e-4) return;
    const target = Math.atan2(dx, dz);
    let diff = target - this.group.rotation.y;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    this.group.rotation.y += diff * Math.min(1, k);
  }

  reset() {
    this.group.position.copy(this.home);
    this.target = null;
    this.group.rotation.y = 0;
    this.faceTo(new THREE.Vector3(0, 0, 0), 1);
  }

  update(dt, ballPos) {
    let moving = false;
    if (this.target) {
      const to = V().subVectors(this.target, this.group.position).setY(0);
      const d = to.length();
      if (d > 0.15) {
        const step = Math.min(d, this.speed * dt);
        this.group.position.addScaledVector(to.normalize(), step);
        this.faceTo(this.target, dt * 10);
        moving = true;
      } else if (ballPos) this.faceTo(ballPos, dt * 8);
    } else if (ballPos) this.faceTo(ballPos, dt * 4);
    this.runW += ((moving ? 1 : 0) - this.runW) * Math.min(1, dt * 8);
    this.run.setEffectiveWeight(this.runW);
    this.idle.setEffectiveWeight(1 - this.runW);
    this.mixer.update(dt * (moving ? this.speed / 6 : 1));
  }

  gloveWorld(out = V()) {
    return this.glove.getWorldPosition(out);
  }
}

export const FIELDER_SPOTS = [
  ['1B', 17.5, -25.5, 6.6],
  ['2B', 9.5, -36.5, 6.8],
  ['SS', -9.5, -36.5, 6.8],
  ['3B', -17.5, -25.5, 6.6],
  ['LF', -46, -80, 7.4],
  ['CF', 0, -96, 7.8],
  ['RF', 46, -80, 7.4],
];

// ---------------------------------------------------------------------------
// Base runner (home team kit). Follows a path of base positions.
// ---------------------------------------------------------------------------
export class Runner {
  constructor(gltf) {
    const { model, mixer, clips } = prepModel(gltf, 1.86, HOME_KIT);
    this.group = new THREE.Group();
    this.group.add(model);
    this.group.visible = false;
    this.mixer = mixer;
    this.idle = mixer.clipAction(clips.idle);
    this.run = mixer.clipAction(clips.run);
    this.idle.play();
    this.run.play();
    this.run.setEffectiveWeight(0);
    this.runW = 0;
    this.path = [];
    this.delay = 0;
    this.speed = 7.6;
    this.onArrive = null;
    this.pending = 0;
  }

  place(pos, faceTo) {
    this.group.position.copy(pos);
    this.path = [];
    this.onArrive = null;
    this.group.visible = true;
    if (faceTo) this.group.rotation.y = Math.atan2(faceTo.x - pos.x, faceTo.z - pos.z);
  }

  runPath(points, delay = 0, onArrive = null) {
    this.path = points.map((p) => p.clone().setY(0));
    this.delay = delay;
    this.onArrive = onArrive;
  }

  get busy() {
    return this.group.visible && this.path.length > 0;
  }

  update(dt) {
    if (this.pending > 0) {
      this.pending -= dt;
      if (this.pending > 0) return;
      this.group.visible = true;
    }
    if (!this.group.visible) return;
    let moving = false;
    if (this.path.length) {
      if (this.delay > 0) this.delay -= dt;
      else {
        let step = this.speed * dt;
        while (step > 0 && this.path.length) {
          const to = V().subVectors(this.path[0], this.group.position).setY(0);
          const d = to.length();
          if (d <= step) {
            this.group.position.copy(this.path[0]);
            this.path.shift();
            step -= d;
          } else {
            this.group.position.addScaledVector(to.normalize(), step);
            const yaw = Math.atan2(to.x, to.z);
            let diff = yaw - this.group.rotation.y;
            diff = Math.atan2(Math.sin(diff), Math.cos(diff));
            this.group.rotation.y += diff * Math.min(1, dt * 12);
            step = 0;
          }
        }
        moving = this.path.length > 0;
        if (!this.path.length && this.onArrive) {
          const cb = this.onArrive;
          this.onArrive = null;
          cb(this);
        }
      }
    }
    this.runW += ((moving ? 1 : 0) - this.runW) * Math.min(1, dt * 10);
    this.run.setEffectiveWeight(this.runW);
    this.idle.setEffectiveWeight(1 - this.runW);
    this.mixer.update(dt * (moving ? 1.25 : 1));
  }
}

// ---------------------------------------------------------------------------
// Catcher (pitcher mode only). Crouches behind the plate facing the mound and
// holds the glove up where the pitch is targeted.
// ---------------------------------------------------------------------------
export class Catcher {
  constructor(gltf) {
    const { model, mixer, clips } = prepModel(gltf, 1.85, AWAY_KIT);
    this.group = new THREE.Group();
    this.group.position.set(0, 0, 1.05);
    this.group.rotation.y = Math.PI; // face the pitcher (-Z)
    this.model = model;
    this.model.position.y = -0.62; // crouch: the leg IK keeps the feet on the ground
    this.group.add(model);
    this.group.visible = false;
    this.mixer = mixer;
    mixer.clipAction(clips.idle).play();
    this.bones = {};
    for (const n of ['Hips', 'Spine', 'Spine1', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot'])
      this.bones[n] = findBone(model, n);
    this.glove = makeGlove();
    this.glove.scale.multiplyScalar(1.5);
    this.group.add(this.glove);
    this.target = new THREE.Vector3(0, 0.75, 0);
    this.gloveTarget = this.target.clone();
  }

  setTarget(x, y) {
    this.target.set(x, y, 0);
  }

  update(dt) {
    if (!this.group.visible) return;
    this.mixer.update(dt);
    this.gloveTarget.lerp(this.target, Math.min(1, dt * 12));
    const b = this.bones;
    this.group.updateMatrixWorld(true);
    const side = new THREE.Vector3(1, 0, 0).applyQuaternion(this.group.quaternion);
    rotateBoneWorld(b.Spine, side, 0.35);
    this.model.updateMatrixWorld(true);
    const L = (x, y, z) => this.group.localToWorld(V().set(x, y, z));
    solveLimb(b.LeftUpLeg, b.LeftLeg, b.LeftFoot, L(0.34, 0.08, 0.05), L(0.7, 0.5, 1.2));
    solveLimb(b.RightUpLeg, b.RightLeg, b.RightFoot, L(-0.34, 0.08, 0.05), L(-0.7, 0.5, 1.2));
    // glove a little in front of the plate plane, toward the catcher
    const g = this.gloveTarget.clone().setZ(0.45);
    g.y = THREE.MathUtils.clamp(g.y, 0.25, 1.35);
    solveLimb(b.LeftArm, b.LeftForeArm, b.LeftHand, g, L(1, 0.2, 0));
    solveLimb(b.RightArm, b.RightForeArm, b.RightHand, L(-0.25, 0.55, 0.35), L(-1, 0.6, -0.3));
    const lh = b.LeftHand.getWorldPosition(V());
    this.glove.position.copy(this.group.worldToLocal(lh));
  }
}
