import * as THREE from 'three';
import { buildStadium } from './field.js';
import { loadModels, Batter, Pitcher, Catcher, Fielder, Runner, FIELDER_SPOTS } from './characters.js';
import { BaseRunners } from './runners.js';
import { Net, normalizeCode } from './net.js';
import { Game, LEVELS, PITCHER_LEVELS } from './game.js';
import { Input } from './input.js';
import { Sound } from './audio.js';
import { UI, loadSave, writeSave } from './ui.js';

const mobile = matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
if (mobile) document.body.classList.add('touch');

const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !mobile || devicePixelRatio < 2, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? 1.75 : 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog('#cfe6ff', 180, 520);
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.05, 1500);

// Lights
scene.add(new THREE.HemisphereLight('#dbeeff', '#4a6a3a', 1.4));
const sun = new THREE.DirectionalLight('#fff4e0', 2.6);
sun.position.set(-30, 60, 40);
sun.target.position.set(0, 0, -20);
sun.castShadow = true;
sun.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 10, far: 160 });
sun.shadow.bias = -0.0005;
scene.add(sun, sun.target);

const ui = new UI(loadSave());
const sound = new Sound();
const stadium = buildStadium(scene, { mobile });

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

let game = null;
let input = null;
let diff = ui.save.diff || 'rookie';
let lastMode = null;
let lastLevel = 0;
let pitchesSeen = 0;

async function boot() {
  ui.show('loading');
  const models = await loadModels((p) => ui.setLoading(p * 0.9, 'Loading players…'));
  ui.setLoading(0.95, 'Warming up…');

  const batter = new Batter(models.player);
  scene.add(batter.group);
  const pitcher = new Pitcher(models.player);
  scene.add(pitcher.group);
  const fielders = FIELDER_SPOTS.map(([n, x, z, s]) => {
    const f = new Fielder(models.player, n, x, z, s);
    scene.add(f.group);
    return f;
  });

  const catcher = new Catcher(models.player);
  scene.add(catcher.group);
  const runners = new BaseRunners(scene, [0, 1, 2, 3].map(() => new Runner(models.player)));

  input = new Input(canvas, camera, { onSwing: () => game?.swing() });
  game = new Game({ scene, camera, stadium, batter, pitcher, catcher, fielders, runners, sound, ui, input });
  if (import.meta.env.DEV) window.__game = game;
  renderer.compile(scene, camera);
  ui.setLoading(1);
  ui.setDifficulty(diff);
  ui.show('menu');
  requestAnimationFrame(loop);
}

// ------------------------------------------------------------------ menus
function startMode(mode, level = 0) {
  sound.unlock();
  lastMode = mode;
  lastLevel = level;
  ui.hideScreens();
  ui.showHUD(true);
  game.start(mode, level, diff);
}

document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action],[data-diff]');
  if (!btn) return;
  sound.unlock();
  if (btn.dataset.diff) {
    diff = btn.dataset.diff;
    ui.save.diff = diff;
    writeSave(ui.save);
    ui.setDifficulty(diff);
    return;
  }
  switch (btn.dataset.action) {
    case 'clutch':
      ui.renderLevels((i) => startMode('clutch', i));
      ui.show('levels');
      break;
    case 'pitcher':
      ui.renderLevels((i) => startMode('pitcher', i), true);
      ui.show('levels');
      break;
    case 'derby':
      startMode('derby');
      break;
    case 'practice':
      startMode('practice');
      break;
    case 'howto':
      ui.show('howto');
      break;
    case 'back':
      ui.show('menu');
      break;
    case 'resume':
      game.paused = false;
      ui.hideScreens();
      break;
    case 'restart':
      game.paused = false;
      startMode(lastMode, lastLevel);
      break;
    case 'next':
      startMode(lastMode, Math.min((lastMode === 'pitcher' ? PITCHER_LEVELS : LEVELS).length - 1, lastLevel + 1));
      break;
    case 'mp':
      ui.mpShowChoose('');
      break;
    case 'mp-create':
      mpCreate();
      break;
    case 'mp-join':
      mpJoin();
      break;
    case 'mp-ready':
      mpToggleReady();
      break;
    case 'mp-leave':
      lobbyReset();
      ui.show('menu');
      break;
    case 'mp-room':
      mpBackToRoom();
      break;
    case 'quit':
      if (lastMode === 'mp') lobbyReset();
      game.paused = false;
      game.stop();
      ui.showHUD(false);
      ui.hideBanner();
      ui.show('menu');
      break;
  }
});

function openPause() {
  if (!game || game.state === 'idle') return;
  // an online match can't be frozen: show the menu but keep playing
  const online = game.mode === 'mp';
  document.querySelector('#pause [data-action="restart"]').style.display = online ? 'none' : '';
  document.querySelector('#pause h2').textContent = online ? 'Menu' : 'Paused';
  if (!online) game.paused = true;
  ui.show('pause');
}
document.getElementById('pausebtn').addEventListener('click', openPause);
const swingBtn = document.getElementById('swingbtn');
swingBtn.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  sound.unlock();
  game?.swing();
});
addEventListener('keydown', (e) => {
  // 1-6 pick a pitch in pitcher mode
  if (/^Digit[1-6]$/.test(e.code) && game?.mode === 'pitcher' && !game.paused) ui.pickPitchByIndex(+e.code.slice(5) - 1);
  if (e.code === 'Escape' && game && game.state !== 'idle' && e.target.tagName !== 'INPUT') {
    const open = !document.getElementById('pause').classList.contains('hidden');
    if (open) {
      game.paused = false;
      ui.hideScreens();
    } else openPause();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game && game.state !== 'idle' && !game.paused && game.mode !== 'mp') {
    game.paused = true;
    ui.show('pause');
  }
});

// ------------------------------------------------------------------ multiplayer lobby
const lobby = { net: null, connected: false, myReady: false, oppReady: false, inGame: false };

function lobbyReset() {
  lobby.net?.close();
  Object.assign(lobby, { net: null, connected: false, myReady: false, oppReady: false, inGame: false });
}

function refreshPlayers() {
  if (!lobby.net) return;
  ui.mpPlayers({ isHost: lobby.net.isHost, connected: lobby.connected, myReady: lobby.myReady, oppReady: lobby.oppReady });
}

function wireNet(net) {
  net.on('connected', () => {
    if (lobby.net !== net) return;
    lobby.connected = true;
    lobby.myReady = false;
    lobby.oppReady = false;
    ui.mpStatus(net.isHost ? 'Player 2 joined!' : 'Connected to the room.');
    refreshPlayers();
  });
  net.on('message', (msg) => {
    if (lobby.net !== net) return;
    if (msg.t === 'ready') {
      lobby.oppReady = !!msg.v;
      refreshPlayers();
      maybeStart();
    } else if (msg.t === 'start') {
      if (!net.isHost) beginMatch();
    } else if (msg.t === 'full') {
      lobbyReset();
      ui.mpShowChoose('That room already has two players.');
    } else if (msg.t === 'bye') {
      opponentLeft();
    } else if (lobby.inGame) game.mpOnMessage(msg);
  });
  net.on('disconnected', () => lobby.net === net && opponentLeft());
  net.on('error', (text) => ui.mpStatus(text));
}

function opponentLeft() {
  const wasInGame = lobby.inGame;
  lobby.connected = false;
  lobby.myReady = false;
  lobby.oppReady = false;
  lobby.inGame = false;
  if (wasInGame) game.mpDisconnected();
  if (lobby.net && !lobby.net.isHost) {
    // the room belonged to player 1; it is gone now
    lobby.net.close();
    lobby.net = null;
    if (!wasInGame) ui.mpShowChoose('Player 1 closed the room.');
    return;
  }
  if (!wasInGame) {
    ui.mpStatus('Player 2 left. Waiting for someone to join…');
    refreshPlayers();
  }
}

async function mpCreate() {
  lobbyReset();
  const net = new Net();
  lobby.net = net;
  wireNet(net);
  ui.mpStatus('Creating room…');
  try {
    const code = await net.host();
    if (lobby.net !== net) return;
    ui.mpShowRoom(code, true);
    refreshPlayers();
    ui.mpStatus('Waiting for player 2 to join…');
  } catch (err) {
    lobbyReset();
    ui.mpShowChoose(err.message);
  }
}

async function mpJoin() {
  const code = normalizeCode(ui.mpCode());
  if (code.length !== 5) return ui.mpStatus('Enter the 5-character room code.');
  lobbyReset();
  const net = new Net();
  lobby.net = net;
  wireNet(net);
  ui.mpStatus('Joining room ' + code + '…');
  try {
    await net.join(code);
    if (lobby.net !== net) return;
    lobby.connected = true;
    ui.mpShowRoom(code, false);
    ui.mpStatus('Connected. Press Ready when you are set.');
    refreshPlayers();
  } catch (err) {
    lobbyReset();
    ui.mpShowChoose(err.message);
  }
}

function mpToggleReady() {
  if (!lobby.net || !lobby.connected) return;
  lobby.myReady = !lobby.myReady;
  lobby.net.send({ t: 'ready', v: lobby.myReady });
  refreshPlayers();
  maybeStart();
}

function maybeStart() {
  if (lobby.net?.isHost && lobby.connected && lobby.myReady && lobby.oppReady) {
    lobby.net.send({ t: 'start' });
    beginMatch();
  }
}

function beginMatch() {
  lobby.myReady = false;
  lobby.oppReady = false;
  lobby.inGame = true;
  sound.unlock();
  lastMode = 'mp';
  ui.hideScreens();
  ui.showHUD(true);
  game.start('mp', 0, 'pro', lobby.net);
}

function mpBackToRoom() {
  lobby.inGame = false;
  lobby.myReady = false;
  if (!lobby.net) return ui.mpShowChoose('The room was closed.');
  ui.mpShowRoom(lobby.net.code, lobby.net.isHost);
  refreshPlayers();
  ui.mpStatus(lobby.connected ? 'Press Ready for a rematch.' : 'Waiting for player 2 to join…');
}

// tell the other player right away when this tab closes
addEventListener('pagehide', () => lobby.net?.close());

document.getElementById('mp-code').addEventListener('keydown', (e) => {
  e.stopPropagation(); // don't let typing move the batting circle
  if (e.key === 'Enter') mpJoin();
});

// ------------------------------------------------------------------ loop
const timer = new THREE.Timer();
timer.connect(document);
let elapsed = 0;

function applyFov(base) {
  const a = camera.aspect;
  // keep a minimum horizontal field of view in portrait
  const f = a < 1.15 ? Math.min(1.9, 1.15 / a) : 1;
  const v = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(base / 2)) * f));
  if (Math.abs(camera.fov - v) > 0.01) {
    camera.fov = v;
    camera.updateProjectionMatrix();
  }
}

function loop() {
  requestAnimationFrame(loop);
  timer.update();
  let dt = Math.min(timer.getDelta(), 0.05);
  if (import.meta.env.DEV && window.__timeScale) dt *= window.__timeScale; // test hook
  elapsed += dt;
  const paused = game.paused;
  if (!paused) {
    input.update(dt);
    const prev = game.pitchCount;
    game.update(dt);
    if (game.pitchCount !== prev && ++pitchesSeen > 4) ui.hideHint();
    game.batter.update(dt);
    game.pitcher.update(dt);
    game.catcher.update(dt);
    const bp = game.ball.visible ? game.ball.position : null;
    for (const f of game.fielders) f.update(dt, bp);
    game.runners.update(dt);
    stadium.update(dt, elapsed);
  }
  if (game.state === 'idle') {
    // slow orbit for the menu background
    const a = elapsed * 0.05;
    camera.position.set(Math.sin(a) * 40, 22, 25 + Math.cos(a) * 15);
    camera.lookAt(0, 0, -40);
    applyFov(50);
  } else applyFov(game.camFov);
  renderer.render(scene, camera);
}

boot().catch((err) => {
  console.error(err);
  ui.setLoading(0, 'Failed to load: ' + err.message);
});
