(function () {
  'use strict';
  const { Game } = window.BomEngine;
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const ITEM_ICON = { revive: '👼', range: '💦', speed: '👟', bomb: '🎈', heal: '❤️' };
  const TEAM_NAME = ['Đỏ', 'Xanh'];
  const TEAM_COLOR = ['#ff5d73', '#4da3ff'];

  // ---------- Trạng thái chung ----------
  const S = {
    mode: null,        // 'offline' | 'online'
    myId: null,
    game: null,        // Game cục bộ khi chơi với máy
    offlineMode: 'solo',
    state: null,       // trạng thái để vẽ
    disp: {},          // vị trí hiển thị mượt
    room: null,
    ws: null, online: false, clientId: null,
    lastDir: [null, null],
    local: ['me'],     // id các người chơi điều khiển trên máy này
    deadAt: {},        // thời điểm chết (cho hiệu ứng)
  };

  const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  if (isTouch) document.body.classList.add('touch');

  function show(id) { $$('.screen').forEach(e => e.classList.toggle('active', e.id === id)); if (id === 'game') resize(); }
  let toastT;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2500); }
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- Tên ----------
  const nameInput = $('#nameInput');
  try { nameInput.value = localStorage.getItem('bomName') || ''; } catch (e) { /* bỏ qua */ }
  if (!nameInput.value) nameInput.value = 'Người chơi ' + Math.floor(Math.random() * 900 + 100);
  function myName() { const n = nameInput.value.trim().slice(0, 14) || 'Người chơi'; try { localStorage.setItem('bomName', n); } catch (e) { /* bỏ qua */ } return n; }
  nameInput.addEventListener('change', () => sendWs({ type: 'hello', name: myName() }));

  // ---------- Âm thanh ----------
  let actx = null;
  function beep(freq, dur, type = 'sine', vol = 0.15, slide = 0) {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = type; o.frequency.value = freq;
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), actx.currentTime + dur);
      g.gain.setValueAtTime(vol, actx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + dur);
      o.connect(g).connect(actx.destination); o.start(); o.stop(actx.currentTime + dur);
    } catch (e) { /* không có âm thanh */ }
  }
  function sfx(ev) {
    switch (ev.type) {
      case 'bomb': beep(320, 0.08, 'triangle'); break;
      case 'boom': beep(180, 0.35, 'sawtooth', 0.12, -140); break;
      case 'shield': beep(600, 0.2, 'sine', 0.1, 300); break;
      case 'shieldHit': beep(900, 0.12, 'square', 0.07); break;
      case 'wall': beep(140, 0.12, 'square', 0.08); break;
      case 'item': beep(700, 0.1, 'triangle', 0.12, 500); break;
      case 'down': beep(400, 0.5, 'sine', 0.15, -300); break;
      case 'revive': beep(500, 0.3, 'triangle', 0.14, 600); break;
      case 'dead': beep(200, 0.6, 'sawtooth', 0.1, -150); break;
    }
  }

  // ---------- Mạng ----------
  function connect() {
    if (location.protocol === 'file:') return netFail();
    let ws;
    try { ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host); } catch (e) { return netFail(); }
    S.ws = ws;
    const timer = setTimeout(() => { if (!S.online) { try { ws.close(); } catch (e) { /* */ } netFail(); } }, 4000);
    ws.onopen = () => {
      clearTimeout(timer); S.online = true;
      $('#netStatus').textContent = 'đã kết nối'; $('#onlineControls').classList.remove('hidden'); $('#offlineNote').classList.add('hidden');
      sendWs({ type: 'hello', name: myName() });
    };
    ws.onmessage = e => onMsg(JSON.parse(e.data));
    ws.onclose = () => {
      clearTimeout(timer);
      if (S.online) { S.online = false; toast('Mất kết nối máy chủ'); if (S.mode === 'online') backToMenu(); }
      netFail();
    };
    ws.onerror = () => {};
  }
  function netFail() {
    $('#netStatus').textContent = 'ngoại tuyến';
    $('#onlineControls').classList.add('hidden'); $('#offlineNote').classList.remove('hidden');
  }
  function sendWs(m) { if (S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify(m)); }

  function onMsg(m) {
    switch (m.type) {
      case 'welcome': S.clientId = m.id; break;
      case 'rooms': renderRoomList(m.rooms); break;
      case 'error': toast(m.msg); break;
      case 'kicked': toast('Bạn đã bị mời ra khỏi phòng'); S.room = null; show('menu'); break;
      case 'room':
        S.room = m.room; renderRoom();
        if (m.room.state === 'waiting' && !$('#game').classList.contains('active')) show('lobby');
        break;
      case 'start':
        S.mode = 'online'; S.myId = m.you; S.state = null; S.disp = {}; S.deadAt = {}; FX.length = 0;
        S.local = [m.you]; S.lastDir = [null, null]; buildPads();
        $('#overlay').classList.add('hidden'); show('game');
        break;
      case 'state':
        if (S.mode !== 'online') return;
        handleEvents(m.s.events, S.state, m.s);
        S.state = m.s;
        if (m.s.over) showResult();
        break;
    }
  }

  function renderRoomList(rooms) {
    const ul = $('#roomList');
    if (!rooms.length) { ul.innerHTML = '<li class="muted">Chưa có phòng nào. Hãy tạo phòng hoặc ghép ngẫu nhiên!</li>'; return; }
    ul.innerHTML = rooms.map(r => `<li class="room" data-code="${r.code}"><span><b>${esc(r.name)}</b> <span class="muted">· ${r.mode === 'duo' ? 'Đấu đôi' : 'Đấu đơn'} · ${r.code}</span></span>
      <span class="tag">${r.state === 'playing' ? 'Đang chơi' : r.count + '/4'}</span></li>`).join('');
  }
  $('#roomList').addEventListener('click', e => { const li = e.target.closest('li.room'); if (li) { myName(); sendWs({ type: 'join', code: li.dataset.code }); } });

  function renderRoom() {
    const r = S.room; if (!r) return;
    const isHost = r.host === S.clientId;
    $('#roomTitle').textContent = r.name;
    $('#roomCode').textContent = r.code;
    $('#roomMode').textContent = r.mode === 'duo' ? 'Đấu đôi (2 vs 2)' : 'Đấu đơn (mỗi người một phe)';
    const as = $('#autoStart');
    if (r.quick && r.autoStartIn != null && r.state === 'waiting') { as.classList.remove('hidden'); as.textContent = `Tự động bắt đầu sau ${r.autoStartIn}s (chỗ trống sẽ là máy)`; }
    else as.classList.add('hidden');
    $('#playerList').innerHTML = r.players.map(p => `<li><span class="dot" style="background:${p.color}"></span>
      <span class="nm">${esc(p.name)}${p.id === S.clientId ? ' (bạn)' : ''}${p.id === r.host ? ' 👑' : ''}${p.bot ? ' 🤖' : ''}</span>
      ${r.mode === 'duo' ? `<span class="team${p.team}">Đội ${TEAM_NAME[p.team]}</span>` : ''}
      ${isHost && p.id !== S.clientId ? `<button class="btn danger" data-kick="${p.id}">Mời ra</button>` : ''}</li>`).join('')
      + Array.from({ length: 4 - r.players.length }, () => '<li class="muted">— Chỗ trống —</li>').join('');
    $('#teamRow').classList.toggle('hidden', r.mode !== 'duo');
    $('#addBotBtn').classList.toggle('hidden', !isHost || r.quick);
    $('#startBtn').classList.toggle('hidden', !isHost);
    $('#addBotBtn').disabled = r.players.length >= 4;
    $('#hostNote').textContent = isHost ? 'Bạn là chủ phòng. Gửi mã phòng cho bạn bè để cùng chơi.' : 'Đang chờ chủ phòng bắt đầu...';
  }
  $('#playerList').addEventListener('click', e => { const b = e.target.closest('[data-kick]'); if (b) sendWs({ type: 'kick', id: b.dataset.kick }); });
  $$('[data-team]').forEach(b => b.onclick = () => sendWs({ type: 'team', team: +b.dataset.team }));
  $('#addBotBtn').onclick = () => sendWs({ type: 'addBot' });
  $('#startBtn').onclick = () => sendWs({ type: 'start' });
  $('#leaveBtn').onclick = () => { sendWs({ type: 'leave' }); S.room = null; show('menu'); };
  $('#quickBtn').onclick = () => { sendWs({ type: 'hello', name: myName() }); sendWs({ type: 'quick', mode: $('#quickMode').value }); };
  $('#createBtn').onclick = () => { sendWs({ type: 'hello', name: myName() }); sendWs({ type: 'create', name: myName() + ' - phòng', mode: $('#createMode').value, isPublic: $('#createPublic').checked }); };
  $('#joinBtn').onclick = () => { const c = $('#codeInput').value.trim(); if (c) { sendWs({ type: 'hello', name: myName() }); sendWs({ type: 'join', code: c }); } };

  // ---------- Chơi với máy / 2 người cùng máy ----------
  function name2() { const n = $('#name2Input').value.trim().slice(0, 14) || 'Người chơi 2'; try { localStorage.setItem('bomName2', n); } catch (e) { /* */ } return n; }
  try { $('#name2Input').value = localStorage.getItem('bomName2') || ''; } catch (e) { /* */ }
  function startOffline(cfg) {
    S.offlineMode = cfg; S.mode = 'offline'; S.myId = 'me'; S.disp = {}; S.deadAt = {}; FX.length = 0;
    const me = myName(), P1 = { id: 'me', name: me }, P2 = { id: 'me2', name: name2() };
    const bot = (id, name, team) => ({ id, name, team, bot: true });
    const presets = {
      solo: ['solo', [P1, bot('b1', 'Máy 1'), bot('b2', 'Máy 2'), bot('b3', 'Máy 3')]],
      duo: ['duo', [{ ...P1, team: 0 }, bot('b1', 'Máy 1', 1), bot('b2', 'Đồng đội', 0), bot('b3', 'Máy 2', 1)]],
      pvp: ['solo', [P1, P2]],
      coop: ['duo', [{ ...P1, team: 0 }, bot('b1', 'Máy 1', 1), { ...P2, team: 0 }, bot('b2', 'Máy 2', 1)]],
      duo2: ['duo', [{ ...P1, team: 0 }, { ...P2, team: 1 }, bot('b1', 'Máy (P1)', 0), bot('b2', 'Máy (P2)', 1)]],
      ffa: ['solo', [P1, P2, bot('b1', 'Máy 1'), bot('b2', 'Máy 2')]],
    };
    const [mode, players] = presets[cfg];
    S.local = players.some(p => p.id === 'me2') ? ['me', 'me2'] : ['me'];
    S.lastDir = [null, null]; held.forEach(h => (h.length = 0));
    S.game = new Game({ mode, players });
    S.state = S.game.getState();
    $('#overlay').classList.add('hidden');
    buildPads();
    show('game');
  }
  $$('[data-offline]').forEach(b => b.onclick = () => startOffline(b.dataset.offline));
  $$('[data-local]').forEach(b => b.onclick = () => startOffline(b.dataset.local));

  function backToMenu() {
    if (S.mode === 'online' && S.room) sendWs({ type: 'leave' });
    S.mode = null; S.game = null; S.state = null; S.room = null;
    show('menu');
  }
  $('#menuBtn').onclick = backToMenu;
  let quitAt = 0;
  $('#quitBtn').onclick = () => {
    if (S.state && S.state.over) return backToMenu();
    if (Date.now() - quitAt < 2500) backToMenu(); else { quitAt = Date.now(); toast('Bấm ✕ lần nữa để thoát trận'); }
  };
  $('#againBtn').onclick = () => {
    if (S.mode === 'offline') startOffline(S.offlineMode);
    else { $('#overlay').classList.add('hidden'); show('lobby'); }
  };

  function showResult() {
    const ov = $('#overlay');
    if (!ov.classList.contains('hidden')) return;
    const st = S.state, me = st.players.find(p => p.id === S.myId);
    let text, sub = '';
    if (st.result.draw) { text = '🤝 Hòa!'; sub = 'Các đội cuối cùng gục ngã cùng lúc.'; }
    else if (S.local.length > 1) {
      const won = st.players.filter(p => S.local.includes(p.id) && p.team === st.result.winnerTeam);
      text = won.length === S.local.length ? '🏆 Chiến thắng!' : won.length ? `🏆 ${won[0].name} thắng!` : '💦 Máy thắng rồi!';
    }
    else if (me && st.result.winnerTeam === me.team) { text = '🏆 Chiến thắng!'; }
    else { text = '💦 Thất bại'; }
    if (!st.result.draw) {
      const winners = st.players.filter(p => p.team === st.result.winnerTeam).map(p => p.name).join(', ');
      sub = (st.mode === 'duo' ? `Đội ${TEAM_NAME[st.result.winnerTeam]} thắng: ` : 'Người thắng: ') + winners;
    }
    $('#resultText').textContent = text; $('#resultSub').textContent = sub;
    $('#againBtn').textContent = S.mode === 'offline' ? 'Chơi lại' : 'Về phòng chờ';
    setTimeout(() => ov.classList.remove('hidden'), 900);
  }

  // ---------- Điều khiển ----------
  function setDir(d, slot = 0) {
    if (d === S.lastDir[slot]) return;
    S.lastDir[slot] = d;
    if (S.mode === 'offline' && S.game) S.game.setInput(S.local[slot], d);
    else if (S.mode === 'online' && slot === 0) sendWs({ type: 'input', dir: d });
  }
  function act(a, slot = 0) {
    if (!S.state || slot >= S.local.length) return;
    const me = S.state.players.find(p => p.id === S.local[slot]);
    if (me && me.state === 'downed' && a !== 'revive') a = 'revive'; // khi trọng thương, nút nào cũng dùng thuốc hồi sinh
    if (S.mode === 'offline' && S.game) S.game.pushAction(S.local[slot], a);
    else if (S.mode === 'online') sendWs({ type: 'act', a });
  }

  // ---------- Phím ----------
  const KEYDIR = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right' };
  // 1 người: mũi tên/WASD, Space (hoặc 1) đặt bom, 2 khiên, 3 chướng ngại, 4 hồi sinh
  const SOLO_ACT = { Space: 'bomb', Digit1: 'bomb', Numpad1: 'bomb', Digit2: 'shield', Numpad2: 'shield', Digit3: 'wall', Numpad3: 'wall', Digit4: 'revive', Numpad4: 'revive' };
  // 2 người: bom cố định Shift trái / Shift phải, các phím còn lại tự chọn
  const BOMB_KEY = ['ShiftLeft', 'ShiftRight'];
  const BIND_ROWS = [['up', 'Lên'], ['down', 'Xuống'], ['left', 'Trái'], ['right', 'Phải'], ['bomb', 'Đặt bom'], ['shield', 'Mở khiên'], ['wall', 'Chướng ngại'], ['revive', 'Hồi sinh']];
  const DEFAULT_BINDS = [
    { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', shield: 'Digit2', wall: 'Digit3', revive: 'Digit4' },
    { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', shield: 'Digit8', wall: 'Digit9', revive: 'Digit0' },
  ];
  let BINDS = JSON.parse(JSON.stringify(DEFAULT_BINDS));
  try { const sv = JSON.parse(localStorage.getItem('bomKeys2') || 'null'); if (sv && sv.length === 2) BINDS = sv.map((b, i) => Object.assign({}, DEFAULT_BINDS[i], b)); } catch (e) { /* */ }
  function saveBinds() { try { localStorage.setItem('bomKeys2', JSON.stringify(BINDS)); } catch (e) { /* */ } }
  function keyName(code) {
    if (!code) return '—';
    const M = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ShiftLeft: 'Shift trái', ShiftRight: 'Shift phải', Space: 'Space',
      ControlLeft: 'Ctrl trái', ControlRight: 'Ctrl phải', AltLeft: 'Alt trái', AltRight: 'Alt phải', Enter: 'Enter', Backspace: '⌫', Tab: 'Tab',
      Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`' };
    if (M[code]) return M[code];
    let m = code.match(/^Key(.)$/); if (m) return m[1];
    m = code.match(/^Digit(.)$/); if (m) return m[1];
    m = code.match(/^Numpad(.+)$/); if (m) return 'Num ' + m[1];
    return code;
  }
  function bindOf(slot, k) { return k === 'bomb' ? BOMB_KEY[slot] : BINDS[slot][k]; }
  // Phím -> { slot, dir | act }
  function lookup(code) {
    if (S.local.length > 1) {
      for (let sl = 0; sl < 2; sl++) for (const [k] of BIND_ROWS) {
        if (bindOf(sl, k) !== code) continue;
        return ['up', 'down', 'left', 'right'].includes(k) ? { slot: sl, dir: k } : { slot: sl, act: k };
      }
      return null;
    }
    if (KEYDIR[code]) return { slot: 0, dir: KEYDIR[code] };
    if (SOLO_ACT[code]) return { slot: 0, act: SOLO_ACT[code] };
    return null;
  }
  const held = [[], []];
  window.addEventListener('keydown', e => {
    if (capture) return;
    if (!$('#game').classList.contains('active') || e.target.tagName === 'INPUT') return;
    const k = lookup(e.code);
    if (!k) return;
    e.preventDefault();
    if (k.dir) { const h = held[k.slot]; if (!h.includes(k.dir)) h.push(k.dir); setDir(h[h.length - 1], k.slot); }
    else if (!e.repeat) act(k.act, k.slot);
  });
  window.addEventListener('keyup', e => {
    const k = lookup(e.code);
    if (!k || !k.dir) return;
    const h = held[k.slot], i = h.indexOf(k.dir); if (i >= 0) h.splice(i, 1);
    setDir(h.length ? h[h.length - 1] : null, k.slot);
  });

  // ---------- Bảng cài đặt phím ----------
  let capture = null;
  function renderKeys() {
    $('#keysBody').innerHTML = BIND_ROWS.map(([k, label]) => `<tr><td>${label}</td>${[0, 1].map(sl =>
      `<td><button class="keybtn" data-slot="${sl}" data-k="${k}" ${k === 'bomb' ? 'disabled' : ''}>${esc(keyName(bindOf(sl, k)))}</button></td>`).join('')}</tr>`).join('');
    const mv = sl => ['up', 'left', 'down', 'right'].map(k => `<kbd>${esc(keyName(BINDS[sl][k]))}</kbd>`).join('');
    $('#twoKeysHint').innerHTML = `<b>P1:</b> ${mv(0)} · bom <kbd>Shift trái</kbd><br><b>P2:</b> ${mv(1)} · bom <kbd>Shift phải</kbd>`;
  }
  $('#keysBody').addEventListener('click', e => {
    const b = e.target.closest('.keybtn'); if (!b || b.disabled) return;
    renderKeys(); capture = { slot: +b.dataset.slot, k: b.dataset.k };
    const nb = $(`.keybtn[data-slot="${capture.slot}"][data-k="${capture.k}"]`); nb.classList.add('wait'); nb.textContent = 'Nhấn phím...';
  });
  window.addEventListener('keydown', e => {
    if (!capture) return;
    e.preventDefault(); e.stopPropagation();
    if (e.code === 'Escape') { capture = null; renderKeys(); return; }
    if (BOMB_KEY.includes(e.code)) { toast('Shift trái / phải dành cho phím đặt bom'); return; }
    const { slot, k } = capture, old = BINDS[slot][k];
    for (let sl = 0; sl < 2; sl++) for (const kk in BINDS[sl]) if (BINDS[sl][kk] === e.code) BINDS[sl][kk] = old; // đổi chỗ nếu trùng
    BINDS[slot][k] = e.code; capture = null; saveBinds(); renderKeys();
  }, true);
  $('#keysBtn').onclick = () => { renderKeys(); $('#keysModal').classList.remove('hidden'); };
  $('#keysClose').onclick = () => { capture = null; $('#keysModal').classList.add('hidden'); };
  $('#keysReset').onclick = () => { BINDS = JSON.parse(JSON.stringify(DEFAULT_BINDS)); saveBinds(); capture = null; renderKeys(); };
  $('#keysModal').addEventListener('click', e => { if (e.target.id === 'keysModal') $('#keysClose').click(); });
  renderKeys();
  window.addEventListener('blur', () => { held.forEach((h, i) => { h.length = 0; setDir(null, i); }); });

  // Bộ điều khiển (bàn phím ảo + nút kỹ năng) cho từng người chơi
  const SKILL_DEF = [['bomb', '💣', 'Bom'], ['shield', '🛡️', 'Khiên'], ['wall', '🧱', 'Chướng ngại'], ['revive', '👼', 'Hồi sinh']];
  function padHtml(slot, two) {
    const keys = two ? SKILL_DEF.map(([a]) => keyName(bindOf(slot, a))) : ['Space', '2', '3', '4'];
    const mv = two ? ['up', 'left', 'down', 'right'].map(k => keyName(BINDS[slot][k])).join(' ') : '';
    return `<div class="pad" data-slot="${slot}">${two ? `<div class="ptag">P${slot + 1}<small>${esc(mv)}</small></div>` : ''}
      <div class="dpad"><div class="knob"></div><span class="ar up">▲</span><span class="ar down">▼</span><span class="ar left">◀</span><span class="ar right">▶</span></div>
      <div class="skills">${SKILL_DEF.map(([a, ic, l], i) => `<button class="skill" data-act="${a}"><span class="ic">${ic}</span><span class="lbl">${l}</span><span class="key">${esc(keys[i])}</span><span class="cd"></span><span class="cnt"></span></button>`).join('')}</div></div>`;
  }
  function bindPad(pad) {
    const slot = +pad.dataset.slot, flip = !!pad.closest('#controlsTop');
    const dpad = pad.querySelector('.dpad'), knob = dpad.querySelector('.knob');
    let id = null;
    const mv = e => {
      const r = dpad.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      const len = Math.hypot(dx, dy), max = r.width / 2 - 20, k = len > max ? max / len : 1, sg = flip ? -1 : 1;
      knob.style.transform = `translate(${sg * dx * k}px, ${sg * dy * k}px)`;
      if (len < 14) return setDir(null, slot);
      setDir(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'), slot);
    };
    dpad.addEventListener('pointerdown', e => { e.preventDefault(); id = e.pointerId; dpad.setPointerCapture(e.pointerId); mv(e); });
    dpad.addEventListener('pointermove', e => { if (e.pointerId === id) mv(e); });
    const end = e => { if (e.pointerId !== id) return; id = null; knob.style.transform = ''; setDir(null, slot); };
    dpad.addEventListener('pointerup', end); dpad.addEventListener('pointercancel', end);
    pad.querySelectorAll('.skill').forEach(b => b.addEventListener('pointerdown', e => { e.preventDefault(); act(b.dataset.act, slot); }));
  }
  function buildPads() {
    const two = S.local.length > 1;
    document.body.classList.toggle('two', two);
    $('#controls').innerHTML = padHtml(0, two) + (two && !isTouch ? padHtml(1, two) : '');
    $('#controlsTop').innerHTML = two && isTouch ? padHtml(1, two) : '';
    $('#controlsTop').classList.toggle('hidden', !(two && isTouch));
    $$('.pad').forEach(bindPad);
  }

  document.addEventListener('contextmenu', e => { if ($('#game').classList.contains('active')) e.preventDefault(); });

  // ---------- Vẽ ----------
  const cv = $('#cv'); let ctx = cv.getContext('2d');
  let cs = 40, dpr = 1, top = 16;
  const TOP = 0.95; // khoảng trống phía trên để hiện tên người chơi ở hàng đầu
  function resize() {
    const stage = $('#stage');
    const w = stage.clientWidth - 8, h = stage.clientHeight - 8;
    cs = Math.max(20, Math.min(w / 10, h / (10 + TOP)));
    top = cs * TOP;
    dpr = window.devicePixelRatio || 1;
    cv.style.width = (cs * 10) + 'px'; cv.style.height = (cs * (10 + TOP)) + 'px';
    cv.width = Math.floor(cs * 10 * dpr); cv.height = Math.floor(cs * (10 + TOP) * dpr);
  }
  window.addEventListener('resize', resize);
  if (window.ResizeObserver) new ResizeObserver(resize).observe($('#stage'));
  window.addEventListener('orientationchange', () => setTimeout(resize, 200));

  function rr(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); }
  function shade(hex, amt) { // amt: -1 tối hơn .. 1 sáng hơn
    const n = parseInt(hex.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255];
    const f = v => Math.round(amt < 0 ? v * (1 + amt) : v + (255 - v) * amt);
    return `rgb(${f(c[0])},${f(c[1])},${f(c[2])})`;
  }
  function lg(x0, y0, x1, y1, a, b) { const g = ctx.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, a); g.addColorStop(1, b); return g; }
  const HAIR = ['#3b2416', '#1d1b26', '#7a4a1e', '#c98a2b', '#5a2d1a', '#2a1f3d'];
  const hairOf = p => HAIR[[...String(p.id)].reduce((s, c) => s + c.charCodeAt(0), 0) % HAIR.length];

  // ---------- Hiệu ứng ----------
  const FX = [];
  const rnd = (a, b) => a + Math.random() * (b - a);
  function burst(x, y, n, kind, colors, power = 1) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = rnd(0.6, 2.2) * power;
      FX.push({ k: kind, x, y, z: rnd(0.05, 0.3), vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.7, vz: rnd(1.5, 4) * power,
        rot: rnd(0, 6), vr: rnd(-10, 10), size: rnd(0.07, 0.16), color: colors[i % colors.length], t: 0, life: rnd(0.7, 1.2) });
    }
  }
  function handleEvents(events, prev, cur) {
    for (const ev of events) {
      sfx(ev);
      if (ev.type === 'break') {
        const type = prev ? prev.grid[ev.y * 10 + ev.x] : '1';
        const cx = ev.x + 0.5, cy = ev.y + 0.6;
        FX.push({ k: 'collapse', gx: ev.x, gy: ev.y, type, t: 0, life: 0.35 });
        burst(cx, cy, 16, 'chunk', type === '2' ? ['#e3f1ff', '#a9c8e6', '#6e94bb'] : ['#d39a5c', '#a86a33', '#7d4a20'], 1);
        for (let i = 0; i < 6; i++) FX.push({ k: 'dust', x: cx + rnd(-0.3, 0.3), y: cy + rnd(-0.2, 0.2), r: rnd(0.15, 0.3), t: 0, life: rnd(0.5, 0.9) });
      } else if (ev.type === 'boom') {
        burst(ev.x + 0.5, ev.y + 0.55, 10, 'drop', ['#bfe9ff', '#7fd0ff', '#ffffff'], 0.9);
      } else if (ev.type === 'dead') {
        const p = (cur || prev).players.find(q => q.id === ev.id);
        if (!p) continue;
        FX.push({ k: 'pop', x: p.x + 0.5, y: p.y + 0.4, t: 0, life: 0.45 });
        burst(p.x + 0.5, p.y + 0.5, 18, 'drop', ['#cfefff', '#8fd8ff', '#ffffff'], 1.2);
        FX.push({ k: 'ghost', p: Object.assign({}, p, { moving: false, facing: 'down' }), x: p.x + 0.5, y: p.y + 0.82, t: 0, life: 2.2 });
        S.deadAt[p.id] = performance.now();
      } else if (ev.type === 'down') {
        const p = (cur || prev).players.find(q => q.id === ev.id);
        if (p) burst(p.x + 0.5, p.y + 0.5, 10, 'drop', ['#cfefff', '#ffffff'], 0.7);
      }
    }
  }
  function stepFx(dt) {
    for (const f of FX) {
      f.t += dt;
      if (f.k === 'chunk' || f.k === 'drop') {
        f.x += f.vx * dt; f.y += f.vy * dt; f.vz -= 11 * dt; f.z += f.vz * dt; f.rot += f.vr * dt;
        if (f.z < 0) { f.z = 0; f.vz *= -0.35; f.vx *= 0.55; f.vy *= 0.55; f.vr *= 0.5; }
      }
    }
    for (let i = FX.length - 1; i >= 0; i--) if (FX[i].t >= FX[i].life) FX.splice(i, 1);
  }
  function drawFxFloor() {
    for (const f of FX) {
      const a = 1 - f.t / f.life;
      if (f.k === 'collapse') {
        // khối sụp xuống và lún vào nền
        const s = f.t / f.life;
        ctx.save(); ctx.globalAlpha = 1 - s;
        const bx = (f.gx + 0.5) * cs, by = (f.gy + 1) * cs;
        ctx.translate(bx, by); ctx.scale(1 + s * 0.25, 1 - s * 0.85); ctx.translate(-bx, -by);
        drawBlock(f.gx, f.gy, f.type);
        ctx.restore();
      } else if (f.k === 'dust') {
        ctx.fillStyle = `rgba(230,220,200,${0.45 * a})`;
        ctx.beginPath(); ctx.arc(f.x * cs, f.y * cs - f.t * cs * 0.3, (f.r + f.t * 0.4) * cs, 0, 7); ctx.fill();
      } else if (f.k === 'pop') {
        const s = f.t / f.life;
        ctx.strokeStyle = `rgba(255,255,255,${a})`; ctx.lineWidth = cs * 0.06 * a + 1;
        ctx.beginPath(); ctx.arc(f.x * cs, f.y * cs, cs * (0.4 + s * 0.6), 0, 7); ctx.stroke();
      }
    }
  }
  function drawFxTop(now) {
    for (const f of FX) {
      const a = Math.min(1, (1 - f.t / f.life) * 3);
      if (f.k === 'chunk') {
        const x = f.x * cs, y = f.y * cs - f.z * cs, s = f.size * cs;
        ctx.fillStyle = `rgba(0,0,0,${0.2 * a})`; ctx.beginPath(); ctx.ellipse(f.x * cs, f.y * cs, s * 0.7, s * 0.3, 0, 0, 7); ctx.fill();
        ctx.save(); ctx.globalAlpha = a; ctx.translate(x, y); ctx.rotate(f.rot);
        ctx.fillStyle = shade(f.color.length === 7 ? f.color : '#a86a33', -0.3); ctx.fillRect(-s / 2, -s / 2 + s * 0.25, s, s * 0.5);
        ctx.fillStyle = f.color; ctx.fillRect(-s / 2, -s / 2, s, s * 0.6);
        ctx.restore();
      } else if (f.k === 'drop') {
        ctx.fillStyle = f.color; ctx.globalAlpha = a * 0.9;
        ctx.beginPath(); ctx.arc(f.x * cs, f.y * cs - f.z * cs, f.size * cs * 0.55, 0, 7); ctx.fill();
        ctx.globalAlpha = 1;
      } else if (f.k === 'ghost') {
        // linh hồn bay lên và mờ dần
        const s = f.t / f.life, rise = s * cs * 1.1, wob = Math.sin(f.t * 6) * cs * 0.06;
        drawHuman(f.p, f.x * cs + wob, f.y * cs - rise, now, { alpha: 0.75 * (1 - s), ghost: true });
      }
    }
  }

  // ---------- Khối 3D ----------
  function drawBlock(gx, gy, v) {
    const x = gx * cs, y = gy * cs, H = cs * 0.4, m = cs * 0.03;
    const ty = y + cs * 0.2 - H, th = cs * 0.8, fy = ty + th, fh = y + cs - fy, w = cs - 2 * m, r = cs * 0.08;
    ctx.fillStyle = 'rgba(0,0,0,.22)';
    rr(x + cs * 0.1, y + cs * 0.82, cs * 0.98, cs * 0.24, cs * 0.1); ctx.fill();
    if (v === '1') { // thùng gỗ
      ctx.fillStyle = lg(0, fy, 0, fy + fh, '#9a5f2c', '#5e3616'); rr(x + m, fy - r, w, fh + r, r); ctx.fill();
      ctx.strokeStyle = 'rgba(40,20,5,.55)'; ctx.lineWidth = Math.max(1, cs * 0.025);
      ctx.beginPath(); ctx.moveTo(x + m * 3, fy + fh * 0.15); ctx.lineTo(x + cs - m * 3, fy + fh * 0.85);
      for (const k of [0.33, 0.66]) { ctx.moveTo(x + m, fy + fh * k); ctx.lineTo(x + cs - m, fy + fh * k); }
      ctx.stroke();
      ctx.fillStyle = lg(0, ty, 0, ty + th, '#e3ab6c', '#b97a3e'); rr(x + m, ty, w, th, r); ctx.fill();
      ctx.strokeStyle = '#7d4a20'; ctx.lineWidth = Math.max(1, cs * 0.035); ctx.stroke();
      ctx.strokeStyle = 'rgba(110,60,20,.5)'; ctx.lineWidth = Math.max(1, cs * 0.02);
      ctx.beginPath();
      for (const k of [0.25, 0.5, 0.75]) { ctx.moveTo(x + m * 3, ty + th * k); ctx.lineTo(x + cs - m * 3, ty + th * k); }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,230,190,.6)'; ctx.beginPath(); ctx.moveTo(x + m + r, ty + 1.5); ctx.lineTo(x + cs - m - r, ty + 1.5); ctx.stroke();
      ctx.fillStyle = '#5e3616';
      for (const [px, py] of [[0.16, 0.12], [0.84, 0.12], [0.16, 0.88], [0.84, 0.88]]) { ctx.beginPath(); ctx.arc(x + cs * px, ty + th * py, cs * 0.025, 0, 7); ctx.fill(); }
    } else { // khối đá băng do người chơi đặt
      ctx.fillStyle = lg(0, fy, 0, fy + fh, '#6f98c2', '#3d5f84'); rr(x + m, fy - r, w, fh + r, r); ctx.fill();
      ctx.strokeStyle = 'rgba(20,40,70,.45)'; ctx.lineWidth = Math.max(1, cs * 0.02);
      ctx.beginPath();
      ctx.moveTo(x + m, fy + fh * 0.5); ctx.lineTo(x + cs - m, fy + fh * 0.5);
      for (const k of [0.33, 0.66]) { ctx.moveTo(x + cs * k, fy); ctx.lineTo(x + cs * k, fy + fh * 0.5); }
      for (const k of [0.18, 0.5, 0.82]) { ctx.moveTo(x + cs * k, fy + fh * 0.5); ctx.lineTo(x + cs * k, fy + fh); }
      ctx.stroke();
      ctx.fillStyle = lg(x, ty, x + cs, ty + th, '#f2f8ff', '#9fc0e2'); rr(x + m, ty, w, th, r); ctx.fill();
      ctx.strokeStyle = '#4c7aa6'; ctx.lineWidth = Math.max(1, cs * 0.03); ctx.stroke();
      ctx.strokeStyle = 'rgba(76,122,166,.45)'; ctx.lineWidth = Math.max(1, cs * 0.02);
      ctx.beginPath(); ctx.moveTo(x + cs * 0.2, ty + th * 0.5); ctx.lineTo(x + cs * 0.8, ty + th * 0.5);
      ctx.moveTo(x + cs * 0.5, ty + th * 0.2); ctx.lineTo(x + cs * 0.5, ty + th * 0.8); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.beginPath(); ctx.ellipse(x + cs * 0.3, ty + th * 0.25, cs * 0.1, cs * 0.05, -0.5, 0, 7); ctx.fill();
    }
  }

  // ---------- Nhân vật chibi (đầu to, mũ trùm tai thú) ----------
  const COSTUMES = ['bear', 'cat', 'bunny', 'dino'];
  function costumeOf(p) {
    const i = window.BomEngine.COLORS.indexOf(p.color);
    return COSTUMES[(i >= 0 ? i : [...String(p.id)].reduce((s, c) => s + c.charCodeAt(0), 0)) % 4];
  }
  function drawHuman(p, fx, fy, now, o = {}) {
    const u = cs / 100 * 1.12, f = p.facing || 'down', side = f === 'left' || f === 'right', dx = f === 'left' ? -1 : 1;
    const ph = p.moving ? now * 15 : 0, sw = p.moving ? Math.sin(ph) : 0;
    const bob = p.moving ? Math.abs(Math.cos(ph)) * 3 * u : Math.sin(now * 3) * 1 * u;
    const g = !!o.ghost, cos = costumeOf(p);
    const base = g ? '#e8f4ff' : p.color, dark = g ? '#b9d3ee' : shade(p.color, -0.35), light = g ? '#ffffff' : shade(p.color, 0.35);
    const skin = g ? '#f4faff' : '#ffe0c4', hair = g ? '#d8e8f8' : hairOf(p), line = g ? 'rgba(120,160,200,.9)' : '#3b2418';
    const E = (x, y, rx, ry, rot, fill, stroke) => {
      ctx.beginPath(); ctx.ellipse(x, y, rx, ry, rot || 0, 0, 7);
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) ctx.stroke();
    };
    ctx.save(); ctx.globalAlpha = o.alpha == null ? 1 : o.alpha;
    ctx.lineWidth = 2.2 * u; ctx.strokeStyle = line; ctx.lineJoin = 'round';
    if (!g && !o.noShadow) E(fx, fy, 22 * u, 7 * u, 0, 'rgba(0,0,0,.28)');
    if (!g && S.state && S.state.mode === 'duo') {
      ctx.save(); ctx.strokeStyle = TEAM_COLOR[p.team]; ctx.lineWidth = 3 * u; E(fx, fy, 25 * u, 8.5 * u, 0, null, true); ctx.restore();
    }
    // bàn chân
    if (side) { E(fx - sw * 6 * u + dx * 2 * u, fy - 3.5 * u, 7 * u, 4.5 * u, 0, dark, true); E(fx + sw * 6 * u + dx * 2 * u, fy - 3.5 * u, 7 * u, 4.5 * u, 0, dark, true); }
    else { E(fx - 8 * u, fy - 3.5 * u - Math.max(0, sw) * 3 * u, 6.5 * u, 4.5 * u, 0, dark, true); E(fx + 8 * u, fy - 3.5 * u - Math.max(0, -sw) * 3 * u, 6.5 * u, 4.5 * u, 0, dark, true); }
    // thân
    const by = fy - 15 * u - bob;
    if (f === 'up' && cos === 'bunny') E(fx, by + 4 * u, 5 * u, 5 * u, 0, '#fff', true); // đuôi thỏ
    if (f !== 'down' && cos === 'dino') { // đuôi khủng long
      ctx.beginPath(); ctx.moveTo(fx - (side ? dx * 8 * u : 6 * u), by + 2 * u); ctx.quadraticCurveTo(fx - (side ? dx * 22 * u : 0), by + 10 * u, fx - (side ? dx * 20 * u : -2 * u), by - 2 * u);
      ctx.lineTo(fx - (side ? dx * 6 * u : -6 * u), by - 4 * u); ctx.closePath(); ctx.fillStyle = base; ctx.fill(); ctx.stroke();
    }
    const arm = (ax, ay, ang) => { ctx.save(); ctx.translate(ax, ay); ctx.rotate(ang); E(0, 4 * u, 5 * u, 7 * u, 0, base, true); E(0, 10 * u, 4 * u, 3.5 * u, 0, skin, true); ctx.restore(); };
    if (side) arm(fx - dx * 6 * u, by - 6 * u, sw * 0.8);
    ctx.fillStyle = lg(fx - 14 * u, 0, fx + 14 * u, 0, light, dark);
    ctx.beginPath(); ctx.ellipse(fx, by, side ? 12 * u : 14 * u, 12 * u, 0, 0, 7); ctx.fill(); ctx.stroke();
    if (f === 'down') E(fx, by + 2 * u, 8 * u, 7 * u, 0, g ? '#fff' : '#fff6e8');
    else if (side) E(fx + dx * 5 * u, by + 2 * u, 5 * u, 7 * u, 0, g ? '#fff' : '#fff6e8');
    if (side) arm(fx + dx * 3 * u, by - 6 * u, -sw * 0.8);
    else { arm(fx - 14 * u, by - 6 * u, 0.5 + sw * 0.3); arm(fx + 14 * u, by - 6 * u, -0.5 - sw * 0.3); }
    // đầu: mũ trùm có tai thú
    const R = 24 * u, hx = fx, hy = fy - 44 * u - bob;
    const inner = g ? '#fff' : '#ffb3c6';
    const earX = side ? [-dx * 4 * u, dx * 8 * u] : [-1, 1].map(s => s * 15 * u);
    if (cos === 'bear') for (const ex of earX) { E(hx + ex, hy - 19 * u, 9 * u, 9 * u, 0, base, true); E(hx + ex, hy - 19 * u, 4.5 * u, 4.5 * u, 0, f === 'up' ? dark : inner); }
    if (cos === 'cat') for (const ex of earX) {
      const s = ex < 0 ? -1 : 1;
      ctx.beginPath(); ctx.moveTo(hx + ex - 9 * u, hy - 14 * u); ctx.lineTo(hx + ex + s * 4 * u, hy - 34 * u); ctx.lineTo(hx + ex + 9 * u, hy - 12 * u); ctx.closePath();
      ctx.fillStyle = base; ctx.fill(); ctx.stroke();
      if (f !== 'up') { ctx.beginPath(); ctx.moveTo(hx + ex - 4 * u, hy - 16 * u); ctx.lineTo(hx + ex + s * 3 * u, hy - 28 * u); ctx.lineTo(hx + ex + 5 * u, hy - 15 * u); ctx.closePath(); ctx.fillStyle = inner; ctx.fill(); }
    }
    if (cos === 'bunny') earX.forEach((ex, i) => {
      const rot = (ex < 0 ? -0.18 : 0.18) + Math.sin(now * 4 + i) * 0.06;
      E(hx + ex * 0.65, hy - 32 * u, 6.5 * u, 16 * u, rot, base, true);
      if (f !== 'up') E(hx + ex * 0.65, hy - 31 * u, 3 * u, 11 * u, rot, inner);
    });
    if (cos === 'dino') {
      const n = side ? [-0.9, -0.45, 0] : [-0.5, 0, 0.5];
      for (const k of n) {
        const a = -Math.PI / 2 + (side ? -dx * (k + 0.2) : k), x0 = hx + Math.cos(a) * R * 0.92, y0 = hy + Math.sin(a) * R * 0.92;
        ctx.beginPath(); ctx.moveTo(x0 + Math.cos(a + 1.57) * 6 * u, y0 + Math.sin(a + 1.57) * 6 * u);
        ctx.lineTo(x0 + Math.cos(a) * 11 * u, y0 + Math.sin(a) * 11 * u); ctx.lineTo(x0 - Math.cos(a + 1.57) * 6 * u, y0 - Math.sin(a + 1.57) * 6 * u);
        ctx.closePath(); ctx.fillStyle = g ? '#fff' : '#ffe066'; ctx.fill(); ctx.stroke();
      }
    }
    const hg = ctx.createRadialGradient(hx - R * 0.4, hy - R * 0.45, R * 0.15, hx, hy, R * 1.05);
    hg.addColorStop(0, light); hg.addColorStop(1, dark);
    ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(hx, hy, R, 0, 7); ctx.fill(); ctx.stroke();
    if (f !== 'up') {
      // khuôn mặt lộ ra khỏi mũ trùm
      const cx = hx + (side ? dx * 6 * u : 0), cy = hy + 4 * u, rx = side ? 15 * u : 18.5 * u, ry = 16.5 * u;
      ctx.save(); ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, 7); ctx.fillStyle = skin; ctx.fill(); ctx.clip();
      ctx.fillStyle = hair; // tóc mái
      for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.ellipse(cx + i * rx * 0.42, cy - ry * 0.95, rx * 0.32, ry * 0.42, i * 0.25, 0, 7); ctx.fill(); }
      ctx.restore();
      ctx.save(); ctx.lineWidth = 1.6 * u; E(cx, cy, rx, ry, 0, null, true); ctx.restore();
      const eyes = side ? [cx + dx * 6 * u] : [cx - 8 * u, cx + 8 * u], ey = cy + 4 * u;
      for (const ex of eyes) {
        if (o.sad) { // mắt nhắm chặt "> <"
          ctx.save(); ctx.lineWidth = 2 * u; ctx.beginPath(); const s = ex < cx || (side && dx < 0) ? 1 : -1;
          ctx.moveTo(ex - s * 3.5 * u, ey - 3.5 * u); ctx.lineTo(ex + s * 2.5 * u, ey); ctx.lineTo(ex - s * 3.5 * u, ey + 3.5 * u); ctx.stroke(); ctx.restore();
        } else if (g) { // nhắm mắt thanh thản
          ctx.save(); ctx.lineWidth = 1.8 * u; ctx.beginPath(); ctx.arc(ex, ey - 1 * u, 3.5 * u, 0.2, Math.PI - 0.2); ctx.stroke(); ctx.restore();
        } else {
          ctx.save(); ctx.lineWidth = 1.4 * u;
          E(ex, ey, side ? 4.5 * u : 5.5 * u, 7 * u, 0, '#fff', true);
          E(ex + (side ? dx * 1.2 * u : 0), ey + 1.2 * u, side ? 3.4 * u : 4.2 * u, 5.4 * u, 0, '#2a1a12');
          E(ex + (side ? dx * 1.2 * u : 0), ey + 2.5 * u, side ? 2 * u : 2.6 * u, 3 * u, 0, p.color && !g ? shade(p.color, -0.2) : '#555');
          E(ex - 1.3 * u + (side ? dx * u : 0), ey - 1.5 * u, 1.8 * u, 2 * u, 0, '#fff');
          E(ex + 1.6 * u + (side ? dx * u : 0), ey + 3 * u, 0.9 * u, 0.9 * u, 0, '#fff');
          ctx.restore();
        }
      }
      const bl = side ? [cx + dx * 9 * u] : [cx - 13 * u, cx + 13 * u];
      for (const b of bl) E(b, cy + 11 * u, 3.8 * u, 2.4 * u, 0, 'rgba(255,110,130,.5)');
      const mx = side ? cx + dx * 11 * u : cx, my = cy + 11.5 * u;
      ctx.save(); ctx.lineWidth = 1.4 * u; ctx.beginPath();
      if (o.sad) { ctx.ellipse(mx, my + 1 * u, 2.5 * u, 3 * u, 0, 0, 7); ctx.fillStyle = '#7a2a2a'; ctx.fill(); }
      else { ctx.arc(mx, my - 1 * u, 3 * u, 0.15, Math.PI - 0.15); ctx.closePath(); ctx.fillStyle = '#c4455a'; ctx.fill(); ctx.stroke(); }
      ctx.restore();
    } else {
      // nhìn từ phía sau: đường may trên mũ
      ctx.save(); ctx.strokeStyle = dark; ctx.lineWidth = 1.5 * u;
      ctx.beginPath(); ctx.moveTo(hx, hy - R + 2 * u); ctx.quadraticCurveTo(hx + 3 * u, hy, hx, hy + R - 3 * u); ctx.stroke(); ctx.restore();
    }
    // bóng sáng trên mũ
    E(hx - R * 0.45, hy - R * 0.55, R * 0.22, R * 0.12, -0.6, 'rgba(255,255,255,.45)');
    if (g) { ctx.save(); ctx.strokeStyle = 'rgba(255,220,100,.95)'; ctx.lineWidth = 2.5 * u; E(hx, hy - R - 12 * u, 12 * u, 4 * u, 0, null, true); ctx.restore(); }
    ctx.restore();
    return hy - R - (cos === 'bunny' ? 24 : cos === 'cat' ? 10 : 6) * u;
  }

  function drawGrave(x, y, now, born) {
    const k = Math.min(1, (now * 1000 - born) / 600);
    if (k <= 0) return;
    const u = cs / 100, bx = (x + 0.5) * cs, by = (y + 0.85) * cs;
    ctx.save(); ctx.globalAlpha = k;
    ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.beginPath(); ctx.ellipse(bx, by, 20 * u, 6 * u, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#6b7380'; rr(bx - 13 * u, by - 34 * u * k, 26 * u, 34 * u * k, [12 * u, 12 * u, 2 * u, 2 * u]); ctx.fill();
    ctx.fillStyle = '#9aa3b1'; rr(bx - 11 * u, by - 34 * u * k, 20 * u, 30 * u * k, [10 * u, 10 * u, 2 * u, 2 * u]); ctx.fill();
    ctx.strokeStyle = '#5a616c'; ctx.lineWidth = 2.5 * u; ctx.beginPath();
    ctx.moveTo(bx - 1 * u, by - 28 * u * k); ctx.lineTo(bx - 1 * u, by - 12 * u * k); ctx.moveTo(bx - 7 * u, by - 23 * u * k); ctx.lineTo(bx + 5 * u, by - 23 * u * k); ctx.stroke();
    ctx.restore();
  }

  function draw(st, dt) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#123a5f'; ctx.fillRect(0, 0, cs * 10, top);
    ctx.setTransform(dpr, 0, 0, dpr, 0, top * dpr);
    const N = 10, now = performance.now() / 1000;
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    stepFx(dt);
    // nền
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      ctx.fillStyle = (x + y) % 2 ? '#3fae6a' : '#47bb73';
      ctx.fillRect(x * cs, y * cs, cs + 0.5, cs + 0.5);
    }
    // tia nước nổ (trên mặt đất)
    for (const [x, y, t, bx, by] of st.flames) {
      const a = Math.min(1, t / 0.35);
      ctx.fillStyle = `rgba(120,210,255,${0.85 * a})`;
      const horiz = y === by && x !== bx, vert = x === bx && y !== by;
      const s = cs * (0.5 + 0.35 * a);
      if (horiz) rr(x * cs, y * cs + (cs - s) / 2, cs, s, s / 2);
      else if (vert) rr(x * cs + (cs - s) / 2, y * cs, s, cs, s / 2);
      else rr(x * cs + cs * 0.05, y * cs + cs * 0.05, cs * 0.9, cs * 0.9, cs * 0.45);
      ctx.fill();
      ctx.fillStyle = `rgba(255,255,255,${0.6 * a})`; ctx.beginPath(); ctx.arc(x * cs + cs / 2, y * cs + cs / 2, s * 0.25, 0, 7); ctx.fill();
    }
    // vật phẩm
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const [x, y, t] of st.items) {
      const bob = Math.sin(now * 4 + x + y) * cs * 0.05;
      ctx.fillStyle = 'rgba(0,0,0,.2)'; ctx.beginPath(); ctx.ellipse(x * cs + cs / 2, y * cs + cs * 0.85, cs * 0.25, cs * 0.07, 0, 0, 7); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.88)'; rr(x * cs + cs * 0.15, y * cs + cs * 0.1 + bob, cs * 0.7, cs * 0.7, cs * 0.18); ctx.fill();
      ctx.font = `${cs * 0.45}px sans-serif`; ctx.fillText(ITEM_ICON[t] || '?', x * cs + cs / 2, y * cs + cs * 0.45 + bob + 1);
    }
    drawFxFloor();
    // vẽ theo chiều sâu: khối, bom, người chơi
    const list = [];
    for (let i = 0; i < 100; i++) if (st.grid[i] !== '0') list.push({ z: Math.floor(i / N) + 0.5, f: () => drawBlock(i % N, Math.floor(i / N), st.grid[i]) });
    for (const b of st.bombs) list.push({ z: b[2] + 0.5, f: () => drawBomb(b, now) });
    const k = S.mode === 'online' ? 1 - Math.exp(-dt * 22) : 1;
    for (const p of st.players) {
      if (p.state === 'dead') { list.push({ z: p.y + 0.4, f: () => drawGrave(p.x, p.y, now, (S.deadAt[p.id] || 0) + 700) }); continue; }
      let d = S.disp[p.id];
      if (!d || Math.hypot(d.x - p.x, d.y - p.y) > 2) d = S.disp[p.id] = { x: p.x, y: p.y };
      d.x += (p.x - d.x) * k; d.y += (p.y - d.y) * k;
      list.push({ z: d.y + 0.51, f: () => drawPlayer(p, d.x * cs + cs / 2, d.y * cs + cs * 0.84, now) });
    }
    list.sort((a, b) => a.z - b.z);
    for (const it of list) it.f();
    drawFxTop(now);
  }

  function drawBomb(b, now) {
    const [, x, y, t] = b;
    const pulse = 1 + Math.sin(now * (6 + (3 - t) * 6)) * 0.06;
    const r = cs * 0.34 * pulse, cx = x * cs + cs / 2, cy = y * cs + cs * 0.48;
    ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.beginPath(); ctx.ellipse(cx, y * cs + cs * 0.85, r * 0.85, r * 0.28, 0, 0, 7); ctx.fill();
    const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.35, r * 0.1, cx, cy, r);
    g.addColorStop(0, '#e6f7ff'); g.addColorStop(0.5, t < 1 ? '#ff7a90' : '#4aa8ff'); g.addColorStop(1, t < 1 ? '#c21f43' : '#0e5bb5');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill();
    ctx.fillStyle = '#0d4f99'; ctx.beginPath(); ctx.moveTo(cx - r * 0.18, cy - r * 0.95); ctx.lineTo(cx + r * 0.18, cy - r * 0.95); ctx.lineTo(cx, cy - r * 1.25); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.beginPath(); ctx.ellipse(cx - r * 0.4, cy - r * 0.4, r * 0.2, r * 0.12, -0.7, 0, 7); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = `bold ${cs * 0.24}px sans-serif`; ctx.fillText(Math.max(1, Math.ceil(t)), cx, cy + 2);
  }

  function drawPlayer(p, fx, fy, now) {
    let headTop;
    if (p.state === 'downed') {
      // bị nhốt trong bong bóng nước, lơ lửng
      const fl = Math.sin(now * 3) * cs * 0.04, bcx = fx, bcy = fy - cs * 0.45 + fl, br = cs * 0.52 + Math.sin(now * 5) * 1.5;
      ctx.fillStyle = 'rgba(0,0,0,.2)'; ctx.beginPath(); ctx.ellipse(fx, fy, cs * 0.3, cs * 0.08, 0, 0, 7); ctx.fill();
      headTop = drawHuman(Object.assign({}, p, { moving: false }), fx, fy - cs * 0.1 + fl, now, { alpha: 0.9, noShadow: true, sad: true });
      const g = ctx.createRadialGradient(bcx - br * 0.4, bcy - br * 0.4, br * 0.1, bcx, bcy, br);
      g.addColorStop(0, 'rgba(255,255,255,.55)'); g.addColorStop(0.6, 'rgba(150,215,255,.3)'); g.addColorStop(1, 'rgba(90,180,255,.55)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(bcx, bcy, br, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = '#ff3355'; ctx.font = `bold ${cs * 0.3}px sans-serif`;
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
      ctx.strokeText(Math.ceil(p.downT), bcx + br * 0.75, bcy - br * 0.75); ctx.fillText(Math.ceil(p.downT), bcx + br * 0.75, bcy - br * 0.75);
      headTop = bcy - br;
    } else {
      headTop = drawHuman(p, fx, fy, now);
      if (p.shieldT > 0) { // khiên dạng vòm
        const a = 0.55 + Math.sin(now * 10) * 0.25, cy = fy - cs * 0.38;
        const g = ctx.createRadialGradient(fx - cs * 0.15, cy - cs * 0.2, cs * 0.05, fx, cy, cs * 0.55);
        g.addColorStop(0, 'rgba(220,255,255,.25)'); g.addColorStop(1, 'rgba(110,230,255,.35)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(fx, cy, cs * 0.45, cs * 0.55, 0, 0, 7); ctx.fill();
        ctx.strokeStyle = `rgba(140,240,255,${a})`; ctx.lineWidth = cs * 0.05; ctx.stroke();
      }
    }
    // tên + thanh máu
    const bw = cs * 0.8, by = headTop - cs * 0.12;
    if (p.state === 'alive') {
      ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.fillRect(fx - bw / 2, by, bw, cs * 0.07);
      ctx.fillStyle = p.hp > 50 ? '#5ee07f' : p.hp > 20 ? '#ffc93f' : '#ff4d6d';
      ctx.fillRect(fx - bw / 2, by, bw * p.hp / p.maxHp, cs * 0.07);
    }
    ctx.font = `bold ${Math.max(9, cs * 0.19)}px sans-serif`; ctx.fillStyle = '#fff';
    ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.lineWidth = 3;
    const li = S.local.indexOf(p.id), label = li < 0 ? p.name : (S.local.length > 1 ? `P${li + 1} ▼ ` : '▼ ') + p.name;
    const lw = ctx.measureText(label).width / 2 + 3, lx = Math.min(cs * 10 - lw, Math.max(lw, fx));
    ctx.strokeText(label, lx, by - cs * 0.11); ctx.fillText(label, lx, by - cs * 0.11);
  }

  // ---------- HUD ----------
  let hudKey = '';
  function updateHud(st) {
    const cards = st.players.map(p => {
      const status = p.state === 'dead' ? '💀 Đã chết' : p.state === 'downed' ? `🫧 Trọng thương ${Math.ceil(p.downT)}s` :
        `💦${p.range} 🎈${p.bombsMax} 👟${p.speedLv} 👼${p.revives}`;
      return `<div class="card ${S.local.includes(p.id) ? 'me' : ''} ${p.state}" style="${st.mode === 'duo' ? `border-left:5px solid ${TEAM_COLOR[p.team]}` : ''}">
        <div class="top"><span style="color:${p.color}">● ${esc(p.name)}</span><span>${p.hp}/${p.maxHp}</span></div>
        <div class="bar"><i style="width:${100 * p.hp / p.maxHp}%"></i></div><div class="st">${status}</div></div>`;
    }).join('');
    if (cards !== hudKey) { hudKey = cards; $('#hud').innerHTML = cards; }
    S.local.forEach((id, slot) => {
      const me = st.players.find(p => p.id === id);
      const pad = document.querySelector(`.pad[data-slot="${slot}"]`);
      if (!me || !pad) return;
      const q = a => pad.querySelector(`.skill[data-act="${a}"]`);
      const setCd = (a, left, total) => {
        const cd = q(a).querySelector('.cd');
        cd.style.height = left > 0 ? (100 * left / total) + '%' : '0';
        cd.textContent = left > 0 ? Math.ceil(left) : '';
      };
      const alive = me.state === 'alive';
      setCd('shield', me.shieldCd, 10); setCd('wall', me.wallCd, 5);
      q('bomb').querySelector('.cnt').textContent = `${me.bombsMax - me.bombsUsed}/${me.bombsMax}`;
      q('revive').querySelector('.cnt').textContent = me.revives;
      q('bomb').classList.toggle('off', !alive || me.bombsUsed >= me.bombsMax);
      q('shield').classList.toggle('off', !alive);
      q('wall').classList.toggle('off', !alive);
      q('revive').classList.toggle('off', me.revives <= 0 || me.state !== 'downed');
      q('revive').classList.toggle('glow', me.revives > 0 && me.state === 'downed');
    });
  }

  // ---------- Trang chủ: nhân vật nhảy nhót + bong bóng ----------
  const sky = $('.sky');
  for (let i = 0; i < 22; i++) {
    const b = document.createElement('span'), sz = 14 + Math.random() * 46;
    b.className = 'bub';
    b.style.cssText = `width:${sz}px;height:${sz}px;left:${Math.random() * 100}%;animation-duration:${9 + Math.random() * 12}s;animation-delay:${-Math.random() * 20}s`;
    sky.appendChild(b);
  }
  const hcv = $('#heroCv'), hctx = hcv.getContext('2d');
  const HERO = window.BomEngine.COLORS.map((c, i) => ({
    id: 'hero' + i, color: c, team: 0, facing: 'down', moving: false,
    turn: { from: 'down', t: 1 }, nextTurn: 1 + i * 0.7, hop: { t: 0, next: 0.4 + i * 0.5, dur: 0.55, h: 0.22 },
  }));
  const ease = x => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  let heroLast = 0;
  function drawHero(t) {
    const w = hcv.clientWidth, h = hcv.clientHeight; if (!w || !h) return;
    const d = window.devicePixelRatio || 1;
    if (hcv.width !== Math.round(w * d) || hcv.height !== Math.round(h * d)) { hcv.width = Math.round(w * d); hcv.height = Math.round(h * d); }
    const now = t / 1000, dt = Math.min(0.05, now - heroLast || 0.016); heroLast = now;
    const oc = ctx, os = cs;
    ctx = hctx; cs = Math.min(h / 1.25, w / 5.2);
    hctx.setTransform(d, 0, 0, d, 0, 0); hctx.clearRect(0, 0, w, h);
    const ground = h - cs * 0.22, cx0 = w / 2;
    // bục cỏ 3D làm sân khấu
    const pw = Math.min(w * 0.96, cs * 5.6), ph = cs * 0.5, px = cx0 - pw / 2, py = ground - ph * 0.55;
    hctx.fillStyle = 'rgba(0,40,100,.25)'; rr(px + 10, py + ph * 0.5, pw, ph + cs * 0.12, ph); hctx.fill();
    hctx.fillStyle = lg(0, py + ph * 0.4, 0, py + ph + cs * 0.16, '#a86a33', '#6b3f1c'); rr(px, py + ph * 0.4, pw, ph * 0.6 + cs * 0.16, ph * 0.5); hctx.fill();
    hctx.fillStyle = lg(0, py, 0, py + ph, '#6fe08f', '#3fae6a'); rr(px, py, pw, ph, ph * 0.5); hctx.fill();
    hctx.save(); rr(px, py, pw, ph, ph * 0.5); hctx.clip();
    hctx.fillStyle = 'rgba(255,255,255,.12)';
    for (let x = px - ph; x < px + pw; x += cs * 0.5) { hctx.beginPath(); hctx.moveTo(x, py); hctx.lineTo(x + cs * 0.25, py); hctx.lineTo(x + cs * 0.25 + ph * 0.5, py + ph); hctx.lineTo(x + ph * 0.5, py + ph); hctx.fill(); }
    hctx.restore();
    // bụi cỏ + hoa nhỏ ở mép bục
    for (let i = 0; i < 9; i++) {
      const fx = px + pw * (0.06 + i * 0.11), fy = py + ph * (i % 2 ? 0.85 : 0.2);
      hctx.fillStyle = i % 3 === 0 ? '#ffe066' : i % 3 === 1 ? '#ff8fab' : '#fff';
      for (let k = 0; k < 5; k++) { const a = k * 1.2566 + now * 0.5; hctx.beginPath(); hctx.arc(fx + Math.cos(a) * cs * 0.035, fy + Math.sin(a) * cs * 0.025, cs * 0.025, 0, 7); hctx.fill(); }
      hctx.fillStyle = '#ffb703'; hctx.beginPath(); hctx.arc(fx, fy, cs * 0.018, 0, 7); hctx.fill();
    }
    // thùng gỗ trang trí hai bên
    const crate = (x, y, sc) => { hctx.save(); hctx.translate(x, y); hctx.scale(sc, sc); drawBlock(0, 0, '1'); hctx.restore(); };
    crate(px - cs * 0.08, ground - cs * 0.95, 0.72);
    crate(px + pw - cs * 0.62, ground - cs * 0.95, 0.72);
    // quả bom nước ở giữa
    const bx = cx0, hopB = Math.abs(Math.sin(now * 2.2)), by = ground - cs * 0.55 - hopB * cs * 0.22, br = cs * 0.2 * (1 + Math.sin(now * 9) * 0.04);
    hctx.fillStyle = 'rgba(0,40,100,.2)'; hctx.beginPath(); hctx.ellipse(bx, ground - cs * 0.02, br * (0.95 - hopB * 0.3), br * 0.25, 0, 0, 7); hctx.fill();
    const g = hctx.createRadialGradient(bx - br * 0.35, by - br * 0.35, br * 0.1, bx, by, br);
    g.addColorStop(0, '#e6f7ff'); g.addColorStop(0.5, '#4aa8ff'); g.addColorStop(1, '#0e5bb5');
    hctx.fillStyle = g; hctx.beginPath(); hctx.ellipse(bx, by, br * (1 + (1 - hopB) * 0.06), br * (1 - (1 - hopB) * 0.06), 0, 0, 7); hctx.fill();
    hctx.fillStyle = '#0d4f99'; hctx.beginPath(); hctx.moveTo(bx - br * 0.18, by - br * 0.95); hctx.lineTo(bx + br * 0.18, by - br * 0.95); hctx.lineTo(bx, by - br * 1.25); hctx.fill();
    hctx.fillStyle = 'rgba(255,255,255,.75)'; hctx.beginPath(); hctx.ellipse(bx - br * 0.4, by - br * 0.4, br * 0.22, br * 0.13, -0.7, 0, 7); hctx.fill();
    // nhân vật: nhảy theo nhịp, xoay người mượt bằng cách co giãn thân
    HERO.forEach((p, i) => {
      const slotX = [-1.75, -0.85, 0.85, 1.75][i];
      p.nextTurn -= dt;
      if (p.nextTurn <= 0) {
        const r = Math.random(), side = slotX < 0 ? 'right' : 'left';
        const target = p.facing === 'down' ? (r < 0.7 ? side : r < 0.85 ? (side === 'right' ? 'left' : 'right') : 'up') : 'down';
        p.turn = { from: p.facing, t: 0 }; p.facing = target;
        p.nextTurn = target === 'down' ? 2 + Math.random() * 2.5 : 0.9 + Math.random() * 1.2;
      }
      p.turn.t = Math.min(1, p.turn.t + dt / 0.42);
      const hp = p.hop; hp.next -= dt;
      if (hp.next <= 0 && hp.t === 0) { hp.t = 0.0001; hp.dur = 0.5 + Math.random() * 0.2; hp.h = 0.16 + Math.random() * 0.12; }
      let jump = 0;
      if (hp.t > 0) {
        hp.t += dt / hp.dur;
        if (hp.t >= 1) { hp.t = 0; hp.next = 0.6 + Math.random() * 1.6; }
        else jump = Math.sin(hp.t * Math.PI) * hp.h * cs;
      }
      p.moving = hp.t > 0;
      const x = cx0 + slotX * cs + Math.sin(now * 0.8 + i * 2) * cs * 0.05;
      const sh = 1 - jump / cs * 1.4;
      hctx.fillStyle = 'rgba(0,40,100,.22)'; hctx.beginPath(); hctx.ellipse(x, ground, cs * 0.24 * sh, cs * 0.07 * sh, 0, 0, 7); hctx.fill();
      // xoay: nửa đầu thu hẹp dáng cũ, nửa sau nở ra dáng mới
      const k = ease(p.turn.t), showNew = k >= 0.5, sx = 0.5 + 0.5 * Math.abs(Math.cos(k * Math.PI));
      const pose = showNew ? p : Object.assign({}, p, { facing: p.turn.from });
      hctx.save(); hctx.translate(x, ground - jump); hctx.scale(sx, 1 + (1 - sx) * 0.06); hctx.translate(-x, -(ground - jump));
      drawHuman(pose, x, ground - jump, now, { noShadow: true });
      hctx.restore();
    });
    ctx = oc; cs = os;
  }
  $('#playNow').onclick = () => startOffline('solo');
  // Bấm tên game ở bất kỳ màn hình nào để về trang chủ
  function goHome() {
    capture = null; $('#keysModal').classList.add('hidden'); $('#overlay').classList.add('hidden');
    if (!$('#menu').classList.contains('active')) {
      if (S.room) sendWs({ type: 'leave' });
      held.forEach((h, i) => { h.length = 0; setDir(null, i); });
      S.mode = null; S.game = null; S.state = null; S.room = null;
      show('menu');
    }
    $('#menu').scrollTo({ top: 0, behavior: 'smooth' });
  }
  $$('[data-home]').forEach(el => el.addEventListener('click', goHome));

  // ---------- Vòng lặp ----------
  let last = performance.now();
  function frame(t) {
    const dt = Math.min(0.05, (t - last) / 1000); last = t;
    if (S.mode === 'offline' && S.game) {
      const prev = S.state;
      S.game.tick(dt);
      S.state = S.game.getState();
      handleEvents(S.game.events, prev, S.state);
      if (S.state.over) showResult();
    }
    if (S.state && $('#game').classList.contains('active')) { draw(S.state, dt); updateHud(S.state); }
    else if ($('#menu').classList.contains('active')) drawHero(t);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  connect();
})();
