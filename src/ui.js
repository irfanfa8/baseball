import { LEVELS, PITCHER_LEVELS } from './game.js';

const $ = (id) => document.getElementById(id);
const dots = (n, max, cls) => Array.from({ length: max }, (_, i) => `<i class="dot ${i < n ? cls : ''}"></i>`).join('');

const SAVE_KEY = 'clutch-slugger-save-v1';

export function loadSave() {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY)) || {};
    return { stars: {}, pstars: {}, derbyBest: 0, diff: 'rookie', ...s, pstars: s.pstars || {} };
  } catch {
    return { stars: {}, pstars: {}, derbyBest: 0, diff: 'rookie' };
  }
}
export function writeSave(s) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}

export class UI {
  constructor(save) {
    this.save = save;
    this.timingTimer = 0;
    this.toastTimer = 0;
  }

  show(id) {
    for (const s of ['loading', 'menu', 'levels', 'howto', 'pause', 'end', 'mp']) $(s).classList.toggle('hidden', s !== id);
  }

  hideScreens() {
    this.show(null);
  }

  setLoading(p, text) {
    $('loadbar').style.width = `${Math.round(p * 100)}%`;
    if (text) $('loadtext').textContent = text;
  }

  setDifficulty(d) {
    for (const b of $('diffseg').querySelectorAll('button')) b.classList.toggle('active', b.dataset.diff === d);
  }

  renderLevels(onPick, pitcher = false) {
    const grid = $('levelgrid');
    grid.innerHTML = '';
    $('levels-title').textContent = pitcher ? 'Pitcher Mode' : 'Clutch Mode';
    const saved = pitcher ? this.save.pstars : this.save.stars;
    (pitcher ? PITCHER_LEVELS : LEVELS).forEach((lv, i) => {
      const stars = saved[i] || 0;
      const unlocked = i === 0 || (saved[i - 1] || 0) > 0;
      const el = document.createElement('button');
      el.className = 'level' + (unlocked ? '' : ' locked');
      el.innerHTML = `<div class="num">LEVEL ${i + 1}</div><div class="name">${lv.name}</div><div class="desc">${lv.desc}</div><div class="stars">${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}</div>`;
      if (unlocked) el.addEventListener('click', () => onPick(i));
      grid.appendChild(el);
    });
  }

  showHUD(v) {
    $('hud').classList.toggle('hidden', !v);
  }

  updateBoard(g) {
    if (g.mode === 'pitcher') return this.updatePitcherBoard(g);
    if (g.mode === 'mp') return this.updateMpBoard(g);
    const clutch = g.mode === 'clutch';
    $('sb-away').textContent = clutch ? g.away : g.mode === 'derby' ? `${10 - g.derbyOuts}` : '-';
    $('sb-home').textContent = clutch ? g.home : g.hrCount;
    document.querySelector('.team.away').textContent = clutch ? 'AWY' : g.mode === 'derby' ? 'OUTS LEFT' : 'PRACTICE';
    document.querySelector('.team.home').textContent = clutch ? 'YOU' : 'HR';
    $('sb-inning').textContent = clutch ? '▼9' : g.mode === 'derby' ? 'DERBY' : 'BP';
    const showCount = clutch;
    document.querySelector('.count').style.display = showCount ? '' : 'none';
    document.querySelector('.diamond').style.display = showCount ? '' : 'none';
    if (showCount) {
      $('balls').innerHTML = dots(g.balls, 3, 'b');
      $('strikes').innerHTML = dots(g.strikes, 2, 's');
      $('outs').innerHTML = dots(g.outs, 2, 'o');
      for (let i = 0; i < 3; i++) $(`base${i + 1}`).classList.toggle('on', !!g.bases[i]);
      const need = g.away - g.home + 1;
      $('sb-goal').textContent = `Level ${g.levelIndex + 1}: score ${need} run${need > 1 ? 's' : ''} to win`;
    } else if (g.mode === 'derby') {
      $('sb-goal').textContent = `Longest: ${g.longest} m • Best: ${this.save.derbyBest} HR`;
    } else {
      $('sb-goal').textContent = `Longest: ${g.longest} m`;
    }
  }

  updatePitcherBoard(g) {
    $('sb-away').textContent = g.away;
    $('sb-home').textContent = g.home;
    document.querySelector('.team.away').textContent = 'YOU';
    document.querySelector('.team.home').textContent = 'CPU';
    $('sb-inning').textContent = '▲9';
    document.querySelector('.count').style.display = '';
    document.querySelector('.diamond').style.display = '';
    $('balls').innerHTML = dots(g.balls, 3, 'b');
    $('strikes').innerHTML = dots(g.strikes, 2, 's');
    $('outs').innerHTML = dots(g.outs, 2, 'o');
    for (let i = 0; i < 3; i++) $(`base${i + 1}`).classList.toggle('on', !!g.bases[i]);
    const need = 3 - g.outs;
    $('sb-goal').textContent = `Level ${g.levelIndex + 1}: get ${need} more out${need > 1 ? 's' : ''}, protect the lead`;
  }

  updateMpBoard(g) {
    const mp = g.mp;
    $('sb-away').textContent = mp.score.guest;
    $('sb-home').textContent = mp.score.host;
    document.querySelector('.team.away').innerHTML = `P2${mp.isHost ? '' : '<span class="you">YOU</span>'}`;
    document.querySelector('.team.home').innerHTML = `P1${mp.isHost ? '<span class="you">YOU</span>' : ''}`;
    $('sb-inning').textContent = `${mp.top ? '▲' : '▼'}${mp.inning}`;
    document.querySelector('.count').style.display = '';
    document.querySelector('.diamond').style.display = '';
    $('balls').innerHTML = dots(g.balls, 3, 'b');
    $('strikes').innerHTML = dots(g.strikes, 2, 's');
    $('outs').innerHTML = dots(g.outs, 2, 'o');
    for (let i = 0; i < 3; i++) $(`base${i + 1}`).classList.toggle('on', !!g.bases[i]);
    $('sb-goal').textContent = `${g.mpBatting ? 'You are batting' : 'You are pitching'} • ${mp.inning > 3 ? 'Extra innings' : '3 innings'}`;
  }

  showMpEnd(title, sub, canRematch) {
    this.showHUD(false);
    this.show('end');
    $('end-title').textContent = title;
    $('end-stars').textContent = '';
    $('end-sub').textContent = sub;
    document.querySelector('#end [data-action="next"]').style.display = 'none';
    document.querySelector('#end [data-action="restart"]').style.display = 'none';
    document.querySelector('#end [data-action="mp-room"]').style.display = canRematch ? '' : 'none';
  }

  // ---- lobby
  mpShowChoose(status = '') {
    this.show('mp');
    $('mp-choose').classList.remove('hidden');
    $('mp-room').classList.add('hidden');
    this.mpStatus(status);
  }

  mpShowRoom(code, isHost) {
    this.show('mp');
    $('mp-choose').classList.add('hidden');
    $('mp-room').classList.remove('hidden');
    $('mp-roomcode').textContent = code;
    document.querySelector('#mp-room .room-note').style.display = isHost ? '' : 'none';
  }

  mpPlayers({ isHost, connected, myReady, oppReady }) {
    const me = isHost ? 'mp-p1' : 'mp-p2';
    const opp = isHost ? 'mp-p2' : 'mp-p1';
    const label = (el, ready, present) => {
      el.textContent = !present ? 'Waiting…' : ready ? 'Ready ✓' : 'Not ready';
      el.classList.toggle('ok', !!(present && ready));
    };
    label($(me), myReady, true);
    label($(opp), oppReady, connected);
    const btn = $('mp-ready');
    btn.disabled = !connected;
    btn.classList.toggle('on', myReady);
    btn.textContent = myReady ? 'Ready ✓' : 'Ready';
  }

  mpStatus(text) {
    $('mp-status').textContent = text;
  }

  mpCode() {
    return $('mp-code').value;
  }

  setActionLabel(text) {
    $('swingbtn').textContent = text;
    document.body.classList.toggle('pitching', text === 'THROW');
  }

  showPitchSelect(pitches, onPick) {
    const box = $('pitchbtns');
    box.innerHTML = '';
    pitches.forEach((p, i) => {
      const b = document.createElement('button');
      b.className = 'pbtn';
      b.dataset.pitch = p.key;
      b.innerHTML = `<i style="background:${p.color}"></i><span class="key">${i + 1}</span>${p.short}<small>${p.kmh} km/h</small>`;
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        onPick(p.key);
      });
      box.appendChild(b);
    });
    this.pitchKeys = pitches.map((p) => p.key);
    this.onPitchPick = onPick;
    $('pitchsel').classList.remove('hidden');
  }

  markPitch(key) {
    for (const b of $('pitchbtns').children) b.classList.toggle('active', b.dataset.pitch === key);
  }

  hidePitchSelect() {
    $('pitchsel').classList.add('hidden');
    this.onPitchPick = null;
  }

  pickPitchByIndex(i) {
    if (this.onPitchPick && this.pitchKeys?.[i]) this.onPitchPick(this.pitchKeys[i]);
  }

  showMeter(green) {
    $('meter-green').style.width = `${green * 100}%`;
    $('meter-yellow').style.width = `${Math.min(1, green * 2.8) * 100}%`;
    $('meter').classList.remove('hidden');
    this.setMeter(0);
  }

  setMeter(u) {
    $('meter-needle').style.left = `${u * 100}%`;
  }

  hideMeter(u) {
    if (u === undefined) return $('meter').classList.add('hidden');
    // keep the stopped needle visible for a moment
    this.setMeter(u);
    clearTimeout(this.meterTimer);
    this.meterTimer = setTimeout(() => $('meter').classList.add('hidden'), 700);
  }

  setPitcherHint(text) {
    $('phint').textContent = text;
  }

  showPitchInfo(name, kmh) {
    $('pitchinfo').innerHTML = `${name}<small>${kmh} km/h</small>`;
    $('pitchinfo').classList.add('show');
  }

  hidePitchInfo() {
    $('pitchinfo').classList.remove('show');
  }

  flashTiming(text, color) {
    const el = $('timing');
    el.textContent = text;
    el.style.color = color || '#fff';
    el.classList.add('show');
    clearTimeout(this.timingTimer);
    this.timingTimer = setTimeout(() => el.classList.remove('show'), 900);
  }

  toast(text) {
    this.flashTiming(text, '#9fd3ff');
  }

  showBanner(title, sub = '', gold = false) {
    $('banner-title').textContent = title;
    $('banner-title').classList.toggle('gold', !!gold);
    $('banner-sub').textContent = sub;
    $('banner').classList.add('show');
  }

  hideBanner() {
    $('banner').classList.remove('show');
  }

  hideHint() {
    $('hint').style.opacity = 0;
  }

  showEnd(g, won, stars) {
    this.showHUD(false);
    this.show('end');
    const next = document.querySelector('#end [data-action="next"]');
    next.style.display = 'none';
    document.querySelector('#end [data-action="restart"]').style.display = '';
    document.querySelector('#end [data-action="mp-room"]').style.display = 'none';
    if (g.mode === 'pitcher') {
      $('end-title').textContent = won ? 'SAVE!' : 'BLOWN SAVE';
      $('end-stars').textContent = won ? '★'.repeat(stars) + '☆'.repeat(3 - stars) : '';
      const allowed = g.home - g.startHome;
      $('end-sub').textContent = won
        ? `Final: YOU ${g.away} - ${g.home} CPU\nRuns allowed: ${allowed}  •  Strikeouts: ${g.stats.k}`
        : `The CPU came back, ${g.home} - ${g.away}.\nTry again!`;
      if (won) {
        this.save.pstars[g.levelIndex] = Math.max(this.save.pstars[g.levelIndex] || 0, stars);
        writeSave(this.save);
        if (g.levelIndex < PITCHER_LEVELS.length - 1) next.style.display = '';
      }
    } else if (g.mode === 'clutch') {
      $('end-title').textContent = won ? 'WALK-OFF WIN!' : 'GAME OVER';
      $('end-stars').textContent = won ? '★'.repeat(stars) + '☆'.repeat(3 - stars) : '';
      $('end-sub').textContent = won
        ? `Final: YOU ${g.home} - ${g.away} AWY\nHits: ${g.stats.hits}  •  Home runs: ${g.stats.hr}`
        : `You came up short, ${g.home} - ${g.away}.\nTry again!`;
      if (won) {
        this.save.stars[g.levelIndex] = Math.max(this.save.stars[g.levelIndex] || 0, stars);
        writeSave(this.save);
        if (g.levelIndex < LEVELS.length - 1) next.style.display = '';
      }
    } else {
      const best = g.hrCount > this.save.derbyBest;
      if (best) {
        this.save.derbyBest = g.hrCount;
        writeSave(this.save);
      }
      $('end-title').textContent = 'DERBY OVER';
      $('end-stars').textContent = `${g.hrCount} HR`;
      $('end-sub').textContent = `Longest: ${g.longest} m  •  Total: ${g.totalDist} m${best ? '\nNEW PERSONAL BEST!' : `\nBest: ${this.save.derbyBest} HR`}`;
    }
  }
}
