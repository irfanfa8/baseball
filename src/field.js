import * as THREE from 'three';
import { BASES, MOUND_Z, MOUND_HEIGHT, fenceR, FENCE_HEIGHT, FOUL_ANGLE } from './constants.js';

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function grassTexture() {
  const t = canvasTexture(512, 512, (g, w, h) => {
    for (let i = 0; i < 8; i++) {
      g.fillStyle = i % 2 ? '#3f8a35' : '#4a9a3e';
      g.fillRect(0, (i * h) / 8, w, h / 8);
    }
    // grain noise
    for (let i = 0; i < 9000; i++) {
      const a = Math.random() * 0.08;
      g.fillStyle = Math.random() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`;
      g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(12, 12);
  t.rotation = Math.PI / 4;
  return t;
}

function dirtTexture() {
  const t = canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#b5814f';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 5000; i++) {
      const a = Math.random() * 0.15;
      g.fillStyle = Math.random() > 0.5 ? `rgba(255,230,200,${a})` : `rgba(60,30,10,${a})`;
      g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(10, 10);
  return t;
}

// Shape helper: field XZ coordinates -> shape XY (shape y = -z), rotated flat afterwards
function flatMesh(shape, material, y) {
  const geo = new THREE.ShapeGeometry(shape, 48);
  geo.rotateX(-Math.PI / 2); // shape (x, y) -> world (x, 0, -y)
  const m = new THREE.Mesh(geo, material);
  m.position.y = y;
  m.receiveShadow = true;
  return m;
}

function line(x1, z1, x2, z2, width, y, mat) {
  const len = Math.hypot(x2 - x1, z2 - z1);
  const geo = new THREE.PlaneGeometry(width, len);
  geo.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geo, mat);
  m.position.set((x1 + x2) / 2, y, (z1 + z2) / 2);
  m.rotation.y = -Math.atan2(x2 - x1, -(z2 - z1));
  m.receiveShadow = true;
  return m;
}

// Closed wall path around the field (clockwise seen from above, starting at the left-field corner)
function wallPath() {
  const pts = [];
  for (let i = 0; i <= 60; i++) {
    const th = -FOUL_ANGLE + (i / 60) * FOUL_ANGLE * 2;
    const r = fenceR(th);
    pts.push(new THREE.Vector2(r * Math.sin(th), -r * Math.cos(th)));
  }
  // right foul wall back toward home
  const q1 = new THREE.Vector2(29, -6.4);
  const r1 = pts[pts.length - 1].clone();
  for (let i = 1; i <= 8; i++) pts.push(r1.clone().lerp(q1, i / 8));
  // arc behind home plate
  const rad = q1.length();
  const a0 = Math.atan2(q1.x, q1.y); // angle measured from +z(=y) axis
  for (let i = 1; i < 20; i++) {
    const a = a0 - (i / 20) * (a0 * 2);
    pts.push(new THREE.Vector2(rad * Math.sin(a), rad * Math.cos(a)));
  }
  const q3 = new THREE.Vector2(-29, -6.4);
  const l1 = pts[0].clone();
  for (let i = 0; i < 8; i++) pts.push(q3.clone().lerp(l1, i / 8));
  return pts; // (x, z)
}

function crowdColors() {
  return ['#c0392b', '#ecf0f1', '#2c3e50', '#2980b9', '#f1c40f', '#e67e22', '#8e44ad', '#16a085', '#d35400', '#bdc3c7', '#1a3f80', '#7f8c8d'];
}

export function buildStadium(scene, { mobile }) {
  const group = new THREE.Group();
  scene.add(group);

  // Sky dome
  const skyGeo = new THREE.SphereGeometry(600, 32, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { top: { value: new THREE.Color('#2f6fd1') }, bottom: { value: new THREE.Color('#cfe6ff') } },
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);} ',
    fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vP; void main(){ float h = clamp(normalize(vP).y*1.6+0.05,0.0,1.0); gl_FragColor = vec4(mix(bottom, top, h),1.0);} ',
  });
  group.add(new THREE.Mesh(skyGeo, skyMat));

  // Grass
  const grassMat = new THREE.MeshLambertMaterial({ map: grassTexture() });
  const grass = new THREE.Mesh(new THREE.CircleGeometry(170, 64).rotateX(-Math.PI / 2), grassMat);
  grass.position.z = -40;
  grass.receiveShadow = true;
  group.add(grass);

  const dirtMat = new THREE.MeshLambertMaterial({ map: dirtTexture() });
  const infieldGrassMat = new THREE.MeshLambertMaterial({ map: grassMat.map });
  const whiteMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });

  // Infield dirt: arc of radius 29m around the mound, closed along the foul lines
  {
    const s = new THREE.Shape();
    const cx = 0, cy = -MOUND_Z; // shape coords (y = -z)
    const R = 29;
    // intersection of the arc with the foul lines (x = |y|)
    s.moveTo(0, -2.5);
    const steps = 48;
    const startA = Math.PI * 0.75 + 0.18, endA = Math.PI * 0.25 - 0.18;
    // left foul line point
    s.lineTo(-Math.SQRT1_2 * 32, Math.SQRT1_2 * 32);
    for (let i = 0; i <= steps; i++) {
      const a = startA + ((endA - startA) * i) / steps;
      s.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
    }
    s.lineTo(Math.SQRT1_2 * 32, Math.SQRT1_2 * 32);
    s.lineTo(0, -2.5);
    group.add(flatMesh(s, dirtMat, 0.01));
    // home plate dirt circle
    group.add(flatMesh(new THREE.Shape().absarc(0, 0, 4.2, 0, Math.PI * 2), dirtMat, 0.012));
  }
  // Infield grass (inside the base paths)
  {
    const d = 27.43 / Math.SQRT2;
    const inset = 1.6;
    const s = new THREE.Shape();
    s.moveTo(0, inset * 1.6 + 1.5);
    s.lineTo(d - inset * 1.4, d);
    s.lineTo(0, 2 * d - inset * 1.6);
    s.lineTo(-d + inset * 1.4, d);
    s.closePath();
    const m = flatMesh(s, infieldGrassMat, 0.02);
    group.add(m);
  }
  // Mound
  {
    const mound = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.8, MOUND_HEIGHT, 32), dirtMat);
    mound.position.set(0, MOUND_HEIGHT / 2, MOUND_Z);
    mound.receiveShadow = true;
    group.add(mound);
    const rubber = new THREE.Mesh(new THREE.BoxGeometry(0.61, 0.03, 0.15), whiteMat);
    rubber.position.set(0, MOUND_HEIGHT + 0.01, MOUND_Z);
    group.add(rubber);
  }
  // Bases
  for (const k of ['first', 'second', 'third']) {
    const bag = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.08, 0.38), whiteMat);
    bag.position.copy(BASES[k]).setY(0.04);
    bag.rotation.y = Math.PI / 4;
    bag.castShadow = true;
    group.add(bag);
  }
  // Home plate (pentagon, point toward the catcher)
  {
    const s = new THREE.Shape();
    const w = 0.2159;
    s.moveTo(-w, 0.0);
    s.lineTo(w, 0.0);
    s.lineTo(w, -0.2159);
    s.lineTo(0, -0.4318);
    s.lineTo(-w, -0.2159);
    s.closePath();
    const plate = flatMesh(s, whiteMat, 0.025);
    plate.position.z = -0.0; // front edge at z = 0... shape y negative -> +z (toward catcher)
    group.add(plate);
  }
  // Chalk lines
  const chalk = new THREE.MeshBasicMaterial({ color: '#f4f4f4' });
  {
    const far = 130;
    group.add(line(0.25, -0.25, far * Math.SQRT1_2, -far * Math.SQRT1_2, 0.1, 0.03, chalk));
    group.add(line(-0.25, -0.25, -far * Math.SQRT1_2, -far * Math.SQRT1_2, 0.1, 0.03, chalk));
    // batter's boxes
    for (const sx of [-1, 1]) {
      const x0 = sx * 0.37, x1 = sx * 1.6, z0 = -0.9, z1 = 0.9;
      group.add(line(x0, z0, x1, z0, 0.07, 0.03, chalk));
      group.add(line(x0, z1, x1, z1, 0.07, 0.03, chalk));
      group.add(line(x0, z0, x0, z1, 0.07, 0.03, chalk));
      group.add(line(x1, z0, x1, z1, 0.07, 0.03, chalk));
    }
  }

  // Warning track (dirt band in front of the outfield wall)
  {
    const pos = [];
    const idx = [];
    const n = 80;
    for (let i = 0; i <= n; i++) {
      const th = -FOUL_ANGLE - 0.05 + (i / n) * (FOUL_ANGLE * 2 + 0.1);
      const r = fenceR(th);
      for (const rr of [r - 5, r + 0.5]) pos.push(rr * Math.sin(th), 0.015, -rr * Math.cos(th));
      if (i < n) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const uv = [];
    for (let i = 0; i < pos.length / 3; i++) uv.push(pos[i * 3] / 4, pos[i * 3 + 2] / 4);
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: dirtMat.map, side: THREE.DoubleSide }));
    m.receiveShadow = true;
    group.add(m);
  }

  // Walls + stands
  const path = wallPath();
  const n = path.length;
  const normals = path.map((p, i) => {
    const a = path[(i - 1 + n) % n], c = path[(i + 1) % n];
    const t = new THREE.Vector2(c.x - a.x, c.y - a.y).normalize();
    // outward normal for clockwise loop seen from above in (x, z)
    let nrm = new THREE.Vector2(-t.y, t.x);
    if (nrm.dot(p) < 0) nrm.multiplyScalar(-1);
    return nrm;
  });

  function strip(heights, offsets, material) {
    // build a ring surface by sweeping a profile along the wall path
    const pos = [];
    const idx = [];
    const rows = heights.length;
    for (let i = 0; i <= n; i++) {
      const p = path[i % n], nr = normals[i % n];
      for (let r = 0; r < rows; r++) pos.push(p.x + nr.x * offsets[r], heights[r], p.y + nr.y * offsets[r]);
    }
    for (let i = 0; i < n; i++) {
      for (let r = 0; r < rows - 1; r++) {
        const a = i * rows + r, b2 = (i + 1) * rows + r;
        idx.push(a, b2, a + 1, a + 1, b2, b2 + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, material);
    group.add(m);
    return m;
  }

  const wallMat = new THREE.MeshLambertMaterial({ color: '#174a2c', side: THREE.DoubleSide });
  strip([0, FENCE_HEIGHT], [0, 0], wallMat);
  const padMat = new THREE.MeshLambertMaterial({ color: '#f1c40f', side: THREE.DoubleSide });
  strip([FENCE_HEIGHT, FENCE_HEIGHT + 0.12], [0, 0], padMat);
  const wallTop = new THREE.MeshLambertMaterial({ color: '#103820', side: THREE.DoubleSide });
  strip([FENCE_HEIGHT + 0.12, FENCE_HEIGHT + 0.12], [0, 1.2], wallTop);

  // Stands: stepped slope
  const ROWS = 22;
  const heights = [], offsets = [];
  for (let r = 0; r <= ROWS; r++) {
    heights.push(FENCE_HEIGHT + 0.12 + r * 0.6, FENCE_HEIGHT + 0.12 + (r + 1) * 0.6);
    offsets.push(1.2 + r * 1.05, 1.2 + r * 1.05);
  }
  heights.push(heights[heights.length - 1] + 6);
  offsets.push(offsets[offsets.length - 1]);
  const standMat = new THREE.MeshLambertMaterial({ color: '#2b3442', side: THREE.DoubleSide });
  strip(heights, offsets, standMat);
  // roof band
  strip([heights[heights.length - 1], heights[heights.length - 1] + 1.2], [offsets[offsets.length - 1], offsets[offsets.length - 1] - 8], new THREE.MeshLambertMaterial({ color: '#1a3f80', side: THREE.DoubleSide }));

  // Crowd (instanced)
  const crowd = (() => {
    const spacing = mobile ? 1.15 : 0.85;
    const perRow = [];
    let total = 0;
    // perimeter length
    let perim = 0;
    const segLen = [];
    for (let i = 0; i < n; i++) {
      const l = path[i].distanceTo(path[(i + 1) % n]);
      segLen.push(l);
      perim += l;
    }
    const rowCount = mobile ? 14 : 20;
    for (let r = 0; r < rowCount; r++) {
      const cnt = Math.floor((perim + r * 6) / spacing);
      perRow.push(cnt);
      total += cnt;
    }
    const geo = new THREE.BoxGeometry(0.5, 0.75, 0.4);
    geo.translate(0, 0.37, 0);
    const mat = new THREE.MeshLambertMaterial();
    const mesh = new THREE.InstancedMesh(geo, mat, total);
    const colors = crowdColors().map((c) => new THREE.Color(c));
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const base = [];
    let k = 0;
    for (let r = 0; r < rowCount; r++) {
      const off = 1.6 + r * 1.05;
      const h = FENCE_HEIGHT + 0.12 + (r + 1) * 0.6;
      const cnt = perRow[r];
      for (let j = 0; j < cnt; j++) {
        // walk along perimeter
        let d = (j / cnt) * perim + Math.random() * 0.2;
        let i = 0;
        while (d > segLen[i] && i < n - 1) {
          d -= segLen[i];
          i++;
        }
        const a = path[i], c = path[(i + 1) % n];
        const t = d / segLen[i];
        const nr = normals[i].clone().lerp(normals[(i + 1) % n], t).normalize();
        const x = a.x + (c.x - a.x) * t + nr.x * off;
        const z = a.y + (c.y - a.y) * t + nr.y * off;
        if (Math.random() < 0.12) continue; // empty seats
        const s = 0.85 + Math.random() * 0.3;
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-nr.x, -nr.y));
        m4.compose(new THREE.Vector3(x, h, z), q, new THREE.Vector3(s, s, s));
        mesh.setMatrixAt(k, m4);
        mesh.setColorAt(k, colors[(Math.random() * colors.length) | 0]);
        base.push({ x, y: h, z, q: q.clone(), s, phase: Math.random() * Math.PI * 2 });
        k++;
      }
    }
    mesh.count = k;
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
    return { mesh, base };
  })();

  // Batter's eye in center field
  {
    const eye = new THREE.Mesh(new THREE.BoxGeometry(34, 14, 2), new THREE.MeshLambertMaterial({ color: '#0f2a1a' }));
    eye.position.set(0, 7, -fenceR(0) - 4);
    group.add(eye);
  }

  // Scoreboard
  const board = (() => {
    const tex = canvasTexture(1024, 384, (g, w, h) => {
      g.fillStyle = '#0a0f1c';
      g.fillRect(0, 0, w, h);
      g.strokeStyle = '#ffd23f';
      g.lineWidth = 10;
      g.strokeRect(8, 8, w - 16, h - 16);
      g.fillStyle = '#ffd23f';
      g.font = 'italic 900 120px Arial';
      g.textAlign = 'center';
      g.fillText('CLUTCH', w / 2, 150);
      g.fillStyle = '#ffffff';
      g.fillText('SLUGGER', w / 2, 290);
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(40, 15), new THREE.MeshBasicMaterial({ map: tex }));
    m.position.set(-55, 40, -150);
    m.lookAt(0, 10, 0);
    group.add(m);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(42, 17, 1.5), new THREE.MeshLambertMaterial({ color: '#1c2230' }));
    frame.position.copy(m.position);
    frame.quaternion.copy(m.quaternion);
    frame.translateZ(-0.9);
    group.add(frame);
    const post = new THREE.Mesh(new THREE.BoxGeometry(3, 40, 3), frame.material);
    post.position.set(m.position.x, 15, m.position.z);
    group.add(post);
    return m;
  })();

  // Distance markers on the wall (feet, like real parks)
  for (const [deg, ft] of [[-45, 330], [-22, 375], [0, 400], [22, 375], [45, 330]]) {
    const th = THREE.MathUtils.degToRad(deg);
    const r = fenceR(th) - 0.35;
    const tex = canvasTexture(128, 64, (g, w, h) => {
      g.fillStyle = '#ffffff';
      g.font = 'bold 52px Arial';
      g.textAlign = 'center';
      g.fillText(String(ft), w / 2, 50);
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.2), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
    m.position.set(r * Math.sin(th), 1.8, -r * Math.cos(th));
    m.lookAt(0, 1.8, 0);
    group.add(m);
  }

  // Foul poles
  for (const sx of [-1, 1]) {
    const r = fenceR(FOUL_ANGLE);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 22, 8), new THREE.MeshLambertMaterial({ color: '#ffd23f' }));
    pole.position.set((sx * r) / Math.SQRT2, 11, -r / Math.SQRT2);
    group.add(pole);
  }

  // Light towers
  for (const [x, z] of [[-75, -40], [75, -40], [-60, -125], [60, -125]]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.9, 42, 8), new THREE.MeshLambertMaterial({ color: '#8a8f99' }));
    const dir = new THREE.Vector2(x, z).normalize();
    const px = x + dir.x * 25, pz = z + dir.y * 25;
    pole.position.set(px, 21, pz);
    group.add(pole);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(12, 6, 1), new THREE.MeshBasicMaterial({ color: '#fffbe6' }));
    panel.position.set(px, 44, pz);
    panel.lookAt(0, 0, -30);
    group.add(panel);
  }

  // Backstop net area (behind the catcher)
  {
    const back = new THREE.Mesh(new THREE.PlaneGeometry(34, 4), new THREE.MeshLambertMaterial({ color: '#1f5a3a', side: THREE.DoubleSide }));
    back.position.set(0, 2, 22);
    group.add(back);
    const pad = new THREE.Mesh(new THREE.PlaneGeometry(34, 0.25), new THREE.MeshLambertMaterial({ color: '#f1c40f', side: THREE.DoubleSide }));
    pad.position.set(0, 4.1, 21.95);
    group.add(pad);
  }

  // Ball shadow helper
  const shadowTex = canvasTexture(64, 64, (g) => {
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(0,0,0,0.6)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
  });

  let cheer = 0;
  function update(dt, time) {
    if (cheer > 0) {
      cheer = Math.max(0, cheer - dt * 0.25);
      const m4 = new THREE.Matrix4();
      const v = new THREE.Vector3();
      const sc = new THREE.Vector3();
      const { mesh, base } = crowd;
      // jump animation only for a slice of the crowd each frame to stay cheap
      for (let i = 0; i < base.length; i++) {
        const b2 = base[i];
        const jump = Math.max(0, Math.sin(time * 9 + b2.phase)) * 0.35 * Math.min(1, cheer * 2);
        v.set(b2.x, b2.y + jump, b2.z);
        sc.setScalar(b2.s);
        m4.compose(v, b2.q, sc);
        mesh.setMatrixAt(i, m4);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  return {
    group,
    shadowTex,
    board,
    update,
    cheer(amount = 1) {
      cheer = Math.max(cheer, amount);
    },
  };
}
