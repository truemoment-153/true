/* ─────────────────────────────────────────────────────────────
   🎡 놀이동산 합동 비서실
   - 실시간 동기화: GunDB 공개 릴레이(기본) / Firebase RTDB / 이 기기(localStorage+BroadcastChannel)
   ───────────────────────────────────────────────────────────── */
(function () {
  'use strict';

  /* ── 상수 ─────────────────────────────────────────────── */
  var CHARS = {
    yellow: { src: 'assets/char-yellow.png', label: '노란 니트' },
    purple: { src: 'assets/char-purple.png', label: '보라 가디건' }
  };
  var STATUS_EMOJI = { '열일 중': '🔥', '수다 중': '💬', '휴식 중': '☕', '외출 중': '🌈' };
  var CFG_KEY = 'po.cfg.v1';
  var ME_KEY = 'po.me.v1';
  var DEFAULT_CFG = {
    room: 'pickle-office',
    mode: 'gun',
    relay: 'https://gunx.pages.dev/gun',
    firebase: ''
  };
  var PRESENCE_TTL = 35000;
  var BUBBLE_TTL = 90000;
  var DEMO = /[?&]demo=1/.test(location.search);

  /* ── 도우미 ───────────────────────────────────────────── */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function uid() { return Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
  function loadJSON(key, fallback) {
    try { var raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; }
    catch (e) { return fallback; }
  }
  function saveJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* private mode */ }
  }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function fmtTime(ts) {
    ts = Number(ts) || 0;
    if (!ts) return '';
    var d = new Date(ts), now = new Date();
    var hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
    if (d.toDateString() === now.toDateString()) return hm;
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm;
  }
  function throttle(fn, wait) {
    var last = 0, timer = null, lastArgs = null;
    return function () {
      lastArgs = arguments;
      var now = Date.now(), left = wait - (now - last);
      if (left <= 0) { last = now; fn.apply(null, lastArgs); }
      else if (!timer) {
        timer = setTimeout(function () { timer = null; last = Date.now(); fn.apply(null, lastArgs); }, left);
      }
    };
  }
  function strip(node) {
    var out = {};
    Object.keys(node || {}).forEach(function (k) { if (k.charAt(0) !== '_') out[k] = node[k]; });
    return out;
  }

  /* ── 설정 / 내 프로필 ─────────────────────────────────── */
  var cfg = Object.assign({}, DEFAULT_CFG, loadJSON(CFG_KEY, {}));
  var roomParam = new URLSearchParams(location.search).get('room');
  if (roomParam) cfg.room = roomParam.slice(0, 40);
  saveJSON(CFG_KEY, cfg);

  var me = Object.assign({
    peer: uid(),
    nick: '공주',
    char: 'yellow',
    status: '열일 중',
    x: 50,
    y: 72,
    tx: 50,
    ty: 72,
    pauseUntil: 0
  }, loadJSON(ME_KEY, {}));
  me.peer = uid(); // 세션마다 새 참가자 (같은 사람이 탭 두 개를 열면 두 캐릭터)
  me.pauseUntil = 0;
  me.x = clamp(Number(me.x) || 50, 8, 92);
  me.y = clamp(Number(me.y) || 72, 34, 92);
  me.tx = me.x;
  me.ty = me.y;

  function saveMe() {
    saveJSON(ME_KEY, { nick: me.nick, char: me.char, status: me.status });
  }

  /* ── DOM ──────────────────────────────────────────────── */
  var el = {
    roomCode: $('#roomCode'), roomChip: $('#roomChip'),
    connChip: $('#connChip'), connText: $('#connText'),
    btnSettings: $('#btnSettings'),
    onlineCount: $('#onlineCount'), noteCount: $('#noteCount'), chatCount: $('#chatCount'),
    nickInput: $('#nickInput'), charPicker: $('#charPicker'), statusPicker: $('#statusPicker'),
    plaza: $('#plaza'), stage: $('#stage'), plazaEmpty: $('#plazaEmpty'), legend: $('#plazaLegend'),
    noteForm: $('#noteForm'), noteInput: $('#noteInput'), noteList: $('#noteList'), noteEmpty: $('#noteEmpty'),
    boardTabs: $('#boardTabs'),
    talkList: $('#talkList'), chatForm: $('#chatForm'), chatInput: $('#chatInput'), quickLines: $('#quickLines'),
    dialog: $('#settingsDialog'), roomInput: $('#roomInput'), relayInput: $('#relayInput'),
    fbInput: $('#fbInput'), fbField: $('#fbField'), relayField: $('#relayField'),
    shareLink: $('#shareLink'), btnCopyLink: $('#btnCopyLink'),
    btnSaveSettings: $('#btnSaveSettings'), btnCancelSettings: $('#btnCancelSettings'), btnCloseSettings: $('#btnCloseSettings'),
    toast: $('#toast'), footMode: $('#footMode'), footRoom: $('#footRoom')
  };

  /* ── 화면 상태 ────────────────────────────────────────── */
  var view = { notes: {}, chats: {}, presence: {}, filter: 'all' };
  var lastNotesSig = '', lastChatsSig = '';
  var lastMsgByOwner = {};

  /* ── 토스트 ───────────────────────────────────────────── */
  var toastTimer = null;
  function toast(message, action) {
    el.toast.innerHTML = '<span></span>';
    el.toast.firstChild.textContent = message;
    if (action) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = action.label;
      b.addEventListener('click', function () { action.run(); hideToast(); });
      el.toast.appendChild(b);
    }
    el.toast.classList.add('is-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, action ? 6500 : 2600);
  }
  function hideToast() { el.toast.classList.remove('is-show'); }

  /* ── 백엔드: 이 기기(localStorage + BroadcastChannel) ─── */
  function createLocalBackend(config, cb) {
    var key = 'po.room.' + config.room;
    var doc = loadJSON(key, { notes: {}, chats: {} });
    doc.notes = doc.notes || {}; doc.chats = doc.chats || {};
    var presence = {};
    var bc = null;
    try { if ('BroadcastChannel' in window) bc = new BroadcastChannel('po-' + config.room); } catch (e) { bc = null; }

    function emit() { cb.data({ notes: doc.notes, chats: doc.chats, presence: presence }); }
    function persist() { saveJSON(key, doc); }
    function post(msg) { try { if (bc) bc.postMessage(msg); } catch (e) { /* noop */ } }
    function broadcastDoc() { post({ type: 'doc', notes: doc.notes, chats: doc.chats }); }

    if (bc) {
      bc.onmessage = function (ev) {
        var m = ev.data || {};
        if (m.type === 'doc') { doc = { notes: m.notes || {}, chats: m.chats || {} }; emit(); }
        else if (m.type === 'presence') { if (m.id !== me.peer) { presence[m.id] = m.data; emit(); } }
        else if (m.type === 'bye') { delete presence[m.id]; emit(); }
        else if (m.type === 'hello') { post({ type: 'presence', id: me.peer, data: cb.me() }); }
      };
    }
    cb.status('local');
    post({ type: 'hello' });
    emit();

    return {
      mode: 'local',
      addNote: function (n) { doc.notes[n.id] = n; persist(); broadcastDoc(); emit(); },
      setNote: function (id, patch) { if (!doc.notes[id]) return; Object.assign(doc.notes[id], patch); persist(); broadcastDoc(); emit(); },
      delNote: function (id) { delete doc.notes[id]; persist(); broadcastDoc(); emit(); },
      addChat: function (c) { doc.chats[c.id] = c; persist(); broadcastDoc(); emit(); },
      setPresence: function (id, data) { presence[id] = data; post({ type: 'presence', id: id, data: data }); },
      dropPresence: function (id) { delete presence[id]; post({ type: 'bye', id: id }); },
      stop: function () { try { if (bc) bc.close(); } catch (e) { /* noop */ } }
    };
  }

  /* ── 백엔드: GunDB ───────────────────────────────────── */
  function createGunBackend(config, cb) {
    var Gun = window.Gun;
    if (typeof Gun !== 'function') { cb.status('offline'); return null; }

    var data = { notes: {}, chats: {}, presence: {} };
    var gun;
    try {
      gun = Gun({ peers: [config.relay], localStorage: true, radisk: true });
    } catch (e) { cb.status('offline'); return null; }

    var root = gun.get('pickle-amusement-office').get('room-' + config.room);
    var notes = root.get('notes');
    var chats = root.get('chats');
    var presence = root.get('presence');

    var emit = throttle(function () {
      cb.data({ notes: data.notes, chats: data.chats, presence: data.presence });
    }, 90);

    notes.map().on(function (v, k) {
      if (!k) return;
      if (v && typeof v === 'object' && typeof v.text === 'string') { data.notes[k] = Object.assign({ id: k }, strip(v)); }
      else if (v === null || v === undefined) { delete data.notes[k]; }
      emit();
    });
    chats.map().on(function (v, k) {
      if (!k) return;
      if (v && typeof v === 'object' && typeof v.text === 'string') { data.chats[k] = Object.assign({ id: k }, strip(v)); }
      else if (v === null || v === undefined) { delete data.chats[k]; }
      emit();
    });
    presence.map().on(function (v, k) {
      if (!k) return;
      if (v && typeof v === 'object' && v.ts) { data.presence[k] = Object.assign({ id: k }, strip(v)); }
      else if (v === null || v === undefined) { delete data.presence[k]; }
      emit();
    });

    cb.status('connecting');
    var settled = false;
    try {
      gun.on('hi', function () { settled = true; cb.status('online'); });
      gun.on('bye', function () { /* 다른 피어가 떠남 - 연결 상태는 hi에서만 갱신 */ });
    } catch (e) { /* 구버전 gun */ }
    setTimeout(function () { if (!settled) cb.status('offline'); }, 9000);
    setTimeout(function () { cb.data({ notes: data.notes, chats: data.chats, presence: data.presence }); }, 60);

    return {
      mode: 'gun',
      addNote: function (n) { notes.get(n.id).put(strip(n)); },
      setNote: function (id, patch) { notes.get(id).put(patch); },
      delNote: function (id) { notes.get(id).put(null); },
      addChat: function (c) { chats.get(c.id).put(strip(c)); },
      setPresence: function (id, d) { presence.get(id).put(strip(d)); },
      dropPresence: function (id) { presence.get(id).put(null); },
      stop: function () { /* gun은 페이지 생명주기를 따름 */ }
    };
  }

  /* ── 백엔드: Firebase RTDB (REST 폴링) ───────────────── */
  function createFirebaseBackend(config, cb) {
    var base = (config.firebase || '').replace(/\/+$/, '');
    if (!/^https?:\/\//.test(base)) { cb.status('offline'); return null; }
    var roomPath = base + '/' + encodeURIComponent(config.room);
    var data = { notes: {}, chats: {}, presence: {} };
    var stopped = false, timer = null;

    function emit() { cb.data({ notes: data.notes, chats: data.chats, presence: data.presence }); }

    function pull() {
      if (stopped) return;
      fetch(roomPath + '.json')
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function (j) {
          j = j || {};
          data.notes = j.notes || {}; data.chats = j.chats || {}; data.presence = j.presence || {};
          cb.status('online'); emit();
        })
        .catch(function () { cb.status('offline'); })
        .then(function () { if (!stopped) timer = setTimeout(pull, 2500); });
    }

    function put(sub, id, val) {
      data[sub][id] = val; emit();
      fetch(roomPath + '/' + sub + '/' + encodeURIComponent(id) + '.json',
        { method: 'PUT', body: JSON.stringify(val) }).catch(function () { });
    }
    function remove(sub, id) {
      delete data[sub][id]; emit();
      fetch(roomPath + '/' + sub + '/' + encodeURIComponent(id) + '.json',
        { method: 'DELETE' }).catch(function () { });
    }

    pull();
    return {
      mode: 'firebase',
      addNote: function (n) { put('notes', n.id, strip(n)); },
      setNote: function (id, patch) {
        if (!data.notes[id]) return;
        Object.assign(data.notes[id], patch); emit();
        fetch(roomPath + '/notes/' + encodeURIComponent(id) + '.json',
          { method: 'PATCH', body: JSON.stringify(patch) }).catch(function () { });
      },
      delNote: function (id) { remove('notes', id); },
      addChat: function (c) { put('chats', c.id, strip(c)); },
      setPresence: function (id, d) { put('presence', id, strip(d)); },
      dropPresence: function (id) { remove('presence', id); },
      stop: function () { stopped = true; clearTimeout(timer); }
    };
  }

  /* ── 동기화 시작/중지 ─────────────────────────────────── */
  var backend = null;

  function startSync() {
    if (backend) { try { backend.stop(); } catch (e) { /* noop */ } backend = null; }
    var handlers = {
      data: onData,
      status: setConnStatus,
      me: function () { return presencePayload(); }
    };
    var made = null;
    if (DEMO) { setConnStatus('local'); setFoot('예시 데이터 미리보기'); return; }
    if (cfg.mode === 'gun') {
      made = createGunBackend(cfg, handlers);
      if (!made) {
        toast('실시간 릴레이를 불러오지 못해 이 기기 모드로 시작했어요');
        setFoot('이 기기만 (자동 대체)');
      }
    } else if (cfg.mode === 'firebase') {
      made = createFirebaseBackend(cfg, handlers);
    } else {
      made = createLocalBackend(cfg, handlers);
    }
    backend = made || createLocalBackend(cfg, handlers);
    if (backend && backend.mode === 'local' && cfg.mode !== 'local' && !DEMO) {
      setConnStatus('local');
    }
    if (backend && backend.mode === 'local') setFoot('이 기기만');
    if (backend && backend.mode === 'gun') setFoot('GunDB 공개 릴레이');
    if (backend && backend.mode === 'firebase') setFoot('Firebase RTDB');
    pushPresence(true);
  }

  function setFoot(text) { if (el.footMode) el.footMode.textContent = text; }

  function setConnStatus(state) {
    var map = {
      online: ['online', cfg.mode === 'firebase' ? 'Firebase 연결' : '실시간 연결'],
      connecting: ['connecting', '연결 중…'],
      local: ['local', '이 기기만 공유'],
      offline: ['offline', cfg.mode === 'firebase' ? 'Firebase 대기' : '오프라인 · 저장 중']
    };
    var m = map[state] || map.connecting;
    el.connChip.setAttribute('data-state', m[0]);
    el.connText.textContent = m[1];
  }

  /* ── 데이터 수신 ──────────────────────────────────────── */
  function signature(map, fields) {
    var keys = Object.keys(map || {}).sort();
    var out = [];
    for (var i = 0; i < keys.length; i++) {
      var row = map[keys[i]] || {};
      var parts = [keys[i]];
      for (var f = 0; f < fields.length; f++) parts.push(String(row[fields[f]]));
      out.push(parts.join('\u0001'));
    }
    return out.join('\u0002');
  }

  function onData(d) {
    view.notes = d.notes || {};
    view.chats = d.chats || {};
    view.presence = d.presence || {};

    var ns = signature(view.notes, ['text', 'done', 'by', 'ts']);
    if (ns !== lastNotesSig) { lastNotesSig = ns; renderNotes(); }
    var cs = signature(view.chats, ['text', 'by', 'ts', 'byId']);
    if (cs !== lastChatsSig) { lastChatsSig = cs; renderChats(); }
    renderCounts();
    renderPresence();
  }

  /* ── 전광판 ───────────────────────────────────────────── */
  function noteRows() {
    return Object.keys(view.notes)
      .map(function (k) { return view.notes[k]; })
      .filter(function (n) { return n && typeof n.text === 'string' && n.text.trim(); })
      .sort(function (a, b) {
        var d = (a.done ? 1 : 0) - (b.done ? 1 : 0);
        return d !== 0 ? d : (Number(b.ts) || 0) - (Number(a.ts) || 0);
      });
  }

  function renderNotes() {
    var rows = noteRows();
    var todo = rows.filter(function (n) { return !n.done; }).length;
    var done = rows.length - todo;

    $$('.tab', el.boardTabs).forEach(function (t) {
      var f = t.getAttribute('data-filter');
      var n = f === 'all' ? rows.length : f === 'todo' ? todo : done;
      var b = t.querySelector('b');
      if (b) b.textContent = n;
      t.classList.toggle('is-active', f === view.filter);
      t.setAttribute('aria-selected', String(f === view.filter));
    });

    var filtered = rows.filter(function (n) {
      if (view.filter === 'todo') return !n.done;
      if (view.filter === 'done') return !!n.done;
      return true;
    });

    el.noteList.innerHTML = filtered.map(function (n) {
      return '<li class="note-item' + (n.done ? ' done' : '') + '" data-id="' + esc(n.id) + '">' +
        '<button class="note-check" type="button" data-act="toggle" aria-label="' + (n.done ? '완료 취소' : '완료로 표시') + '">✓</button>' +
        '<div class="note-body">' +
        '<div class="note-text">' + esc(n.text) + '</div>' +
        '<div class="note-meta">' + esc(n.by || '누군가') + ' · ' + esc(fmtTime(n.ts)) + '</div>' +
        '</div>' +
        '<button class="note-del" type="button" data-act="del" aria-label="삭제">✕</button>' +
        '</li>';
    }).join('');

    el.noteEmpty.hidden = filtered.length > 0;
  }

  el.boardTabs.addEventListener('click', function (e) {
    var btn = e.target.closest('.tab');
    if (!btn) return;
    view.filter = btn.getAttribute('data-filter') || 'all';
    renderNotes();
  });

  el.noteList.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-act]');
    if (!btn) return;
    var li = btn.closest('.note-item');
    var id = li && li.getAttribute('data-id');
    if (!id) return;
    var act = btn.getAttribute('data-act');
    if (!backend) return;
    if (act === 'toggle') {
      var cur = view.notes[id];
      if (!cur) return;
      backend.setNote(id, { done: !cur.done, doneBy: me.nick, doneTs: Date.now() });
    } else if (act === 'del') {
      var removed = view.notes[id];
      backend.delNote(id);
      if (removed) {
        toast('전광판에서 지웠어요', {
          label: '되돌리기', run: function () {
            backend.addNote({ id: removed.id || id, text: removed.text, done: removed.done || false, by: removed.by || me.nick, ts: removed.ts || Date.now() });
          }
        });
      }
    }
  });

  el.noteForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var text = el.noteInput.value.trim();
    if (!text) { el.noteInput.focus(); return; }
    if (!backend) { toast('아직 연결 중이에요. 잠시 후 다시 시도해 주세요'); return; }
    backend.addNote({ id: uid(), text: text.slice(0, 70), done: false, by: me.nick, ts: Date.now() });
    el.noteInput.value = '';
    el.noteInput.focus();
  });

  /* ── 실시간 톡 ────────────────────────────────────────── */
  function chatRows() {
    return Object.keys(view.chats)
      .map(function (k) { return view.chats[k]; })
      .filter(function (c) { return c && typeof c.text === 'string' && c.text.trim(); })
      .sort(function (a, b) { return (Number(a.ts) || 0) - (Number(b.ts) || 0); });
  }

  function lastMessages() {
    var map = {};
    chatRows().forEach(function (c) {
      var key = c.byId || c.by || '?';
      map[key] = c;
    });
    return map;
  }

  function renderChats() {
    var rows = chatRows().slice(-80);
    lastMsgByOwner = lastMessages();
    var nearBottom = el.talkList.scrollHeight - el.talkList.scrollTop - el.talkList.clientHeight < 70;

    if (!rows.length) {
      el.talkList.innerHTML = '<p class="talk-empty">첫 한 줄을 남겨 보세요. 광장 위에 말풍선이 뜬답니다 🎈</p>';
    } else {
      el.talkList.innerHTML = rows.map(function (c) {
        var mine = c.byId === me.peer || (!c.byId && c.by === me.nick);
        var char = CHARS[c.char] ? c.char : 'yellow';
        return '<div class="talk-row' + (mine ? ' mine' : '') + '">' +
          '<span class="talk-ava"><img src="' + CHARS[char].src + '" alt=""></span>' +
          '<div class="talk-bubble">' +
          '<div class="talk-name">' + esc(c.by || '누군가') + '<span class="talk-time">' + esc(fmtTime(c.ts)) + '</span></div>' +
          '<div class="talk-text">' + esc(c.text) + '</div>' +
          '</div>' +
          '</div>';
      }).join('');
    }
    renderBubbles();
    if (nearBottom) el.talkList.scrollTop = el.talkList.scrollHeight;
  }

  el.chatForm.addEventListener('submit', function (e) {
    e.preventDefault();
    sendChat(el.chatInput.value);
  });

  function sendChat(text) {
    text = String(text || '').trim();
    if (!text) { el.chatInput.focus(); return; }
    if (!backend) { toast('아직 연결 중이에요. 잠시 후 다시 시도해 주세요'); return; }
    backend.addChat({
      id: uid(), text: text.slice(0, 80), by: me.nick, byId: me.peer, char: me.char, ts: Date.now()
    });
    el.chatInput.value = '';
    el.talkList.scrollTop = el.talkList.scrollHeight;
  }

  el.quickLines.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-text]');
    if (btn) sendChat(btn.getAttribute('data-text'));
  });

  /* ── 광장: 아바타 ─────────────────────────────────────── */
  var avatars = new Map();
  var stageRect = { w: 1, h: 1 };

  function visiblePeers() {
    var now = Date.now();
    var rows = [];
    Object.keys(view.presence).forEach(function (id) {
      var p = view.presence[id];
      if (!p || !p.nick) return;
      if (Number(p.ts) && now - Number(p.ts) > PRESENCE_TTL) return;
      rows.push({ id: id, nick: String(p.nick).slice(0, 14), char: CHARS[p.char] ? p.char : 'yellow', status: STATUS_EMOJI[p.status] ? p.status : '열일 중', x: Number(p.x), y: Number(p.y), ts: Number(p.ts) });
    });
    if (!rows.some(function (r) { return r.id === me.peer; })) {
      rows.push({ id: me.peer, nick: me.nick, char: me.char, status: me.status, x: me.x, y: me.y, ts: Date.now() });
    }
    return rows;
  }

  function createAvatar(p) {
    var node = document.createElement('div');
    node.className = 'avatar' + (p.id === me.peer ? ' me' : '');
    node.dataset.id = p.id;
    node.innerHTML =
      '<img class="sprite" src="' + CHARS[p.char].src + '" alt="' + esc(p.nick) + ' 캐릭터" draggable="false">' +
      '<span class="shadow"></span>' +
      '<span class="tag"><span class="pickle">🥒</span><b class="nick"></b><span class="st"></span></span>' +
      '<span class="bubble"></span>';
    el.stage.appendChild(node);
    return {
      el: node,
      sprite: node.querySelector('.sprite'),
      nick: node.querySelector('.nick'),
      st: node.querySelector('.st'),
      bubble: node.querySelector('.bubble'),
      char: p.char,
      x: clamp(Number(p.x) || 50, 6, 94),
      y: clamp(Number(p.y) || 70, 30, 94),
      tx: clamp(Number(p.x) || 50, 6, 94),
      ty: clamp(Number(p.y) || 70, 30, 94),
      bubbleText: ''
    };
  }

  function renderPresence() {
    var peers = visiblePeers();
    var seen = {};
    peers.forEach(function (p) { seen[p.id] = true; });

    avatars.forEach(function (av, id) {
      if (!seen[id]) { av.el.remove(); avatars.delete(id); }
    });

    peers.forEach(function (p) {
      var av = avatars.get(p.id);
      if (av && av.char !== p.char) { av.el.remove(); avatars.delete(p.id); av = null; }
      if (!av) { av = createAvatar(p); avatars.set(p.id, av); }
      if (av.nick.textContent !== p.nick) av.nick.textContent = p.nick;
      var st = STATUS_EMOJI[p.status] || '🔥';
      if (av.st.textContent !== st) { av.st.textContent = st; av.st.title = p.status; }
      if (p.id !== me.peer) {
        av.tx = clamp(p.x, 6, 94);
        av.ty = clamp(p.y, 30, 94);
      }
    });

    el.onlineCount.textContent = peers.length;
    el.plazaEmpty.hidden = peers.length > 1;
    renderLegend(peers);
    renderBubbles();
  }

  function renderLegend(peers) {
    var html = peers.slice(0, 6).map(function (p) {
      return '<span class="legend-chip"><i style="background:' + (p.char === 'purple' ? 'var(--lav)' : 'var(--butter)') + '"></i>' + esc(p.nick) + '</span>';
    }).join('');
    if (peers.length > 6) html += '<span class="legend-chip">+' + (peers.length - 6) + '</span>';
    el.legend.innerHTML = html;
  }

  function renderBubbles() {
    var now = Date.now();
    avatars.forEach(function (av, id) {
      var msg = lastMsgByOwner[id];
      if (!msg) {
        var byName = null;
        chatRows().forEach(function (c) { if (c.by === av.nick.textContent) byName = c; });
        msg = byName;
      }
      var fresh = msg && now - (Number(msg.ts) || 0) < BUBBLE_TTL;
      if (fresh && msg.text !== av.bubbleText) {
        av.bubbleText = msg.text;
        av.bubble.textContent = msg.text;
      }
      if (!fresh) av.bubbleText = '';
      av.el.classList.toggle('has-bubble', !!fresh);
    });
  }

  /* ── 광장: 움직임 ─────────────────────────────────────── */
  var lastFrame = 0;
  var lastPush = 0;

  function pickWanderTarget() {
    me.tx = 10 + Math.random() * 80;
    me.ty = 34 + Math.random() * 56;
    me.pauseUntil = Date.now() + 2500 + Math.random() * 4500;
  }

  function frame(ts) {
    if (!lastFrame) lastFrame = ts;
    var dt = Math.min(0.08, (ts - lastFrame) / 1000);
    lastFrame = ts;

    // 내 캐릭터: 목표 지점으로 부드럽게 이동
    var k = 3.2;
    var myAv = avatars.get(me.peer);
    if (myAv) {
      var dx = (me.tx - me.x), dy = (me.ty - me.y);
      var dist = Math.hypot(dx, dy);
      if (dist > 0.4) {
        me.x += dx * Math.min(1, k * dt);
        me.y += dy * Math.min(1, k * dt);
      } else if (Date.now() > me.pauseUntil) {
        pickWanderTarget();
      }
    }

    avatars.forEach(function (av, id) {
      if (id === me.peer) {
        av.x = me.x; av.y = me.y;
      } else {
        var ddx = av.tx - av.x, ddy = av.ty - av.y;
        if (Math.abs(ddx) > 0.05 || Math.abs(ddy) > 0.05) {
          av.x += ddx * Math.min(1, 2.6 * dt);
          av.y += ddy * Math.min(1, 2.6 * dt);
        }
      }
      var moving = Math.abs(av.tx - av.x) > 0.25 || Math.abs(av.ty - av.y) > 0.25;
      if (moving !== av.moving) {
        av.moving = moving;
        av.el.classList.toggle('walking', moving);
      }
      if (av.tx - av.x < -0.12) av.el.classList.add('face-left');
      else if (av.tx - av.x > 0.12) av.el.classList.remove('face-left');

      var depth = clamp((av.y - 28) / 68, 0, 1);
      av.el.style.left =av.x.toFixed(2) + '%';
      av.el.style.top = av.y.toFixed(2) + '%';
      av.el.style.zIndex = String(3 + Math.round(av.y));
      av.el.style.transform = 'translate(-50%,-100%) scale(' + (0.9 + depth * 0.14).toFixed(3) + ')';
    });

    if (Date.now() - lastPush > 900) { lastPush = Date.now(); pushPresence(false); }
    requestAnimationFrame(frame);
  }

  function presencePayload() {
    return { nick: me.nick, char: me.char, status: me.status, x: Number(me.x.toFixed(2)), y: Number(me.y.toFixed(2)), ts: Date.now() };
  }

  var lastSent = { x: -1, y: -1, at: 0 };
  function pushPresence(force) {
    if (!backend) return;
    var t = Date.now();
    var moved = Math.abs(me.x - lastSent.x) > 0.35 || Math.abs(me.y - lastSent.y) > 0.35;
    if (!force && !moved && t - lastSent.at < 12000) return;
    lastSent = { x: me.x, y: me.y, at: t };
    backend.setPresence(me.peer, presencePayload());
  }

  el.plaza.addEventListener('click', function (e) {
    var r = el.plaza.getBoundingClientRect();
    me.tx = clamp(((e.clientX - r.left) / r.width) * 100, 6, 94);
    me.ty = clamp(((e.clientY - r.top) / r.height) * 100, 30, 94);
    me.pauseUntil = Date.now() + 12000;
  });

  document.addEventListener('keydown', function (e) {
    var tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target.isContentEditable) return;
    if (el.dialog.hasAttribute('open')) return;
    var step = 7;
    var used = true;
    switch (e.key) {
      case 'ArrowLeft': case 'a': case 'A': me.tx = clamp(me.tx - step, 6, 94); break;
      case 'ArrowRight': case 'd': case 'D': me.tx = clamp(me.tx + step, 6, 94); break;
      case 'ArrowUp': case 'w': case 'W': me.ty = clamp(me.ty - step, 30, 94); break;
      case 'ArrowDown': case 's': case 'S': me.ty = clamp(me.ty + step, 30, 94); break;
      default: used = false;
    }
    if (used) { me.pauseUntil = Date.now() + 12000; e.preventDefault(); }
  });

  /* ── 카운터 ───────────────────────────────────────────── */
  function renderCounts() {
    var notes = noteRows().filter(function (n) { return !n.done; }).length;
    var today = new Date().toDateString();
    var chats = chatRows().filter(function (c) { return new Date(Number(c.ts) || 0).toDateString() === today; }).length;
    el.noteCount.textContent = notes;
    el.chatCount.textContent = chats;
    el.onlineCount.textContent = visiblePeers().length;
  }

  /* ── 내 프로필 UI ─────────────────────────────────────── */
  el.nickInput.value = me.nick;

  var nickTimer = null;
  el.nickInput.addEventListener('input', function () {
    var v = el.nickInput.value.replace(/\s+/g, ' ').slice(0, 12);
    clearTimeout(nickTimer);
    nickTimer = setTimeout(function () {
      var nick = el.nickInput.value.trim().slice(0, 12);
      if (!nick) return;
      me.nick = nick;
      saveMe();
      pushPresence(true);
      renderPresence();
    }, 320);
  });
  el.nickInput.addEventListener('blur', function () {
    if (!el.nickInput.value.trim()) { el.nickInput.value = me.nick; }
  });

  el.charPicker.addEventListener('click', function (e) {
    var btn = e.target.closest('.char-opt');
    if (!btn) return;
    me.char = btn.getAttribute('data-char');
    saveMe();
    $$('.char-opt', el.charPicker).forEach(function (b) {
      var on = b === btn;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-checked', String(on));
    });
    var av = avatars.get(me.peer);
    if (av) { av.el.remove(); avatars.delete(me.peer); }
    pushPresence(true);
    renderPresence();
  });

  el.statusPicker.addEventListener('click', function (e) {
    var btn = e.target.closest('.status-opt');
    if (!btn) return;
    me.status = btn.getAttribute('data-status');
    saveMe();
    $$('.status-opt', el.statusPicker).forEach(function (b) {
      var on = b === btn;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-checked', String(on));
    });
    pushPresence(true);
    renderPresence();
  });

  function syncProfileUI() {
    el.nickInput.value = me.nick;
    $$('.char-opt', el.charPicker).forEach(function (b) {
      var on = b.getAttribute('data-char') === me.char;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-checked', String(on));
    });
    $$('.status-opt', el.statusPicker).forEach(function (b) {
      var on = b.getAttribute('data-status') === me.status;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-checked', String(on));
    });
  }

  /* ── 방 코드 / 설정 ───────────────────────────────────── */
  function inviteLink() {
    return location.origin + location.pathname + '?room=' + encodeURIComponent(cfg.room);
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }
  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }

  el.roomChip.addEventListener('click', function () {
    copyText(cfg.room).then(function (ok) {
      toast(ok ? '방 코드 "' + cfg.room + '"를 복사했어요' : '방 코드: ' + cfg.room);
    });
  });

  function openSettings() {
    el.roomInput.value = cfg.room;
    el.relayInput.value = cfg.relay;
    el.fbInput.value = cfg.firebase || '';
    el.shareLink.value = inviteLink();
    $$('input[name="syncMode"]').forEach(function (r) { r.checked = r.value === cfg.mode; });
    updateModeFields();
    if (typeof el.dialog.showModal === 'function') el.dialog.showModal();
    else el.dialog.setAttribute('open', '');
  }
  function closeSettings() {
    if (typeof el.dialog.close === 'function') el.dialog.close();
    else el.dialog.removeAttribute('open');
  }
  function updateModeFields() {
    var mode = ($$('input[name="syncMode"]').filter(function (r) { return r.checked; })[0] || {}).value || 'gun';
    el.relayField.hidden = mode !== 'gun';
    el.fbField.hidden = mode !== 'firebase';
  }

  el.btnSettings.addEventListener('click', openSettings);
  el.btnCloseSettings.addEventListener('click', closeSettings);
  el.btnCancelSettings.addEventListener('click', closeSettings);
  $$('input[name="syncMode"]').forEach(function (r) { r.addEventListener('change', updateModeFields); });

  el.btnCopyLink.addEventListener('click', function () {
    copyText(el.shareLink.value).then(function (ok) { toast(ok ? '초대 링크를 복사했어요' : '링크를 복사하지 못했어요'); });
  });

  el.btnSaveSettings.addEventListener('click', function () {
    var room = (el.roomInput.value || '').trim().replace(/\s+/g, '-').slice(0, 40) || DEFAULT_CFG.room;
    var mode = ($$('input[name="syncMode"]').filter(function (r) { return r.checked; })[0] || {}).value || 'gun';
    cfg.room = room;
    cfg.mode = mode;
    cfg.relay = (el.relayInput.value || '').trim() || DEFAULT_CFG.relay;
    cfg.firebase = (el.fbInput.value || '').trim();
    saveJSON(CFG_KEY, cfg);

    el.roomCode.textContent = cfg.room;
    el.footRoom.textContent = cfg.room;
    closeSettings();
    startSync();
    toast('설정을 저장하고 다시 연결했어요');
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && el.dialog.hasAttribute('open')) closeSettings();
  });

  /* ── 예시(데모) 모드 ──────────────────────────────────── */
  function bootstrapDemo() {
    var now = Date.now();
    var demoPeers = [
      { id: 'demo-hanna', nick: '한나', char: 'purple', status: '수다 중', x: 31, y: 62 },
      { id: 'demo-hj', nick: '임현종', char: 'yellow', status: '열일 중', x: 63, y: 74 },
      { id: 'demo-kim', nick: '킴쌤', char: 'purple', status: '휴식 중', x: 76, y: 56 }
    ];
    var presence = {};
    demoPeers.forEach(function (p) { presence[p.id] = { nick: p.nick, char: p.char, status: p.status, x: p.x, y: p.y, ts: now }; });

    var chats = {};
    [
      { by: '한나', byId: 'demo-hanna', char: 'purple', text: '커피 한 잔 하고 올게요 ☕', ts: now - 6 * 60000 },
      { by: '임현종', byId: 'demo-hj', char: 'yellow', text: '다들 수고했어요 🙌', ts: now - 4 * 60000 },
      { by: '킴쌤', byId: 'demo-kim', char: 'purple', text: '자료 정리해서 전광판에 올렸어요!', ts: now - 2 * 60000 },
      { by: '공주', byId: me.peer, char: me.char, text: '광장 분위기 최고네요 🎡', ts: now - 60 * 1000 }
    ].forEach(function (c) {
      var id = 'demo-' + uid();
      chats[id] = Object.assign({ id: id }, c);
    });

    var notes = {};
    [
      { text: '금요일 3시 폴리 관악캠퍼스 상담', done: false, by: '공주', ts: now - 9 * 60000 },
      { text: '한나 생일 선물 사기 🎁', done: false, by: '공주', ts: now - 30 * 60000 },
      { text: '블로그 새 글 예약 발행', done: true, by: '공주', ts: now - 120 * 60000 },
      { text: '이준이 준비물 챙기기', done: false, by: '임현종', ts: now - 45 * 60000 }
    ].forEach(function (n) {
      var id = 'demo-' + uid();
      notes[id] = Object.assign({ id: id }, n);
    });

    onData({ notes: notes, chats: chats, presence: presence });

    var head = el.plaza.closest('.card').querySelector('.plaza-head');
    var flag = document.createElement('span');
    flag.className = 'legend-chip demo-flag';
    flag.textContent = '미리보기 · 예시 데이터';
    if (head) head.appendChild(flag);
    el.plazaEmpty.hidden = true;
  }

  /* ── 시작 ─────────────────────────────────────────────── */
  function boot() {
    el.roomCode.textContent = cfg.room;
    el.footRoom.textContent = cfg.room;
    syncProfileUI();
    renderNotes();
    renderChats();
    renderCounts();

    var myAvatar = createAvatar({ id: me.peer, nick: me.nick, char: me.char, x: me.x, y: me.y });
    avatars.set(me.peer, myAvatar);

    if (DEMO) {
      bootstrapDemo();
    } else {
      startSync();
    }
    requestAnimationFrame(frame);

    setInterval(function () { renderPresence(); renderBubbles(); }, 4000);
    setInterval(function () { pushPresence(false); }, 9000);

    window.addEventListener('pagehide', function () {
      if (backend && me.peer) { try { backend.dropPresence(me.peer); } catch (e) { /* noop */ } }
    });

    // 데모 참가자들도 천천히 돌아다니게
    if (DEMO) {
      setInterval(function () {
        var peers = Object.keys(view.presence);
        peers.forEach(function (id) {
          if (id === me.peer) return;
          view.presence[id].x = clamp(view.presence[id].x + (Math.random() - 0.5) * 26, 10, 90);
          view.presence[id].y = clamp(view.presence[id].y + (Math.random() - 0.5) * 18, 40, 88);
          view.presence[id].ts = Date.now();
        });
        renderPresence();
      }, 4200);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
