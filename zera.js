/* ZERA! — jogo de cartas de descarte para o TÓQUEDI.
   Regras do jogo clássico de descarte (108 cartas, +4 com desafio, "última!"), com nome e arte próprios.
   Mesa 3D com three.js 0.187 e WebGPURenderer (usa WebGL 2 sozinho quando o PC não tem WebGPU).
   Rede: o anfitrião guarda o baralho e as mãos e valida cada jogada; cada um recebe só a própria mão. */
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.webgpu.js';

const COLORS = ['a', 'b', 'c', 'd'];
const CI = { a: { hex: '#F2542D', name: 'Brasa' }, b: { hex: '#1FA9A4', name: 'Mar' }, c: { hex: '#F5B700', name: 'Sol' }, d: { hex: '#7B5CD6', name: 'Uva' } };
const BOTS = ['Bot Zé', 'Bot Lia', 'Bot Tom', 'Bot Bia', 'Bot Rui', 'Bot Ana', 'Bot Léo'];
const rnd = n => crypto.getRandomValues(new Uint32Array(1))[0] % n;
const shuffle = a => { for (let i = a.length - 1; i > 0; i--){ const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
function newDeck(){
  const d = []; let id = 0;
  for (const c of COLORS){
    d.push({ id: id++, c, v: '0' });
    for (const v of ['1','2','3','4','5','6','7','8','9','skip','rev','+2']){ d.push({ id: id++, c, v }); d.push({ id: id++, c, v }); }
  }
  for (let i = 0; i < 4; i++){ d.push({ id: id++, c: 'w', v: 'wild' }); d.push({ id: id++, c: 'w', v: '+4' }); }
  return shuffle(d); /* 108 cartas */
}
const isAction = c => ['skip', 'rev', '+2', '+4'].includes(c.v);
/* com acúmulo ligado e +2/+4 pendente, só dá para responder com outro +2 (em cima de +2) ou +4 */
function canPlay(c, top, color, stack){
  if (!top) return true;
  if (stack > 0) return c.v === '+4' || (c.v === '+2' && top.v === '+2');
  return c.c === 'w' || c.c === color || c.v === top.v;
}

export function init(tq){
  let L = null, H = null, S = null, hand = [], drawnId = null, open = false, V = null, botT = 0, catchT = 0, notified = false;
  const isHost = () => !!L && L.host === tq.id;
  const nameOf = id => S?.players.find(p => p.id === id)?.name || L?.seats.find(s => s.id === id)?.name || tq.nameOf(id);
  const toHost = m => { m.t = 'g'; if (isHost()) hostMsg(tq.id, m); else if (L) tq.send(L.host, m); };

  /* ================= mensagens ================= */
  function onMsg(from, d){
    if (d.k === 'lobby'){
      if (!d.L || d.L.host !== from) return;
      if (L && L.host !== from && (L.running || from > L.host)) return;
      if (L?.host === tq.id && from !== tq.id){ H = null; }
      L = d.L;
      if (!L.running){ S = null; hand = []; V?.reset(); }
      if (!open && !notified){ notified = true; tq.toast(`${L.hostName} abriu uma mesa de ZERA! Clique no botão de cartas.`, 6000); }
      tq.flagGame(open ? 'open' : 'ping'); V?.hud(); return;
    }
    if (d.k === 'close'){ if (L?.host === from) closed('A mesa de ZERA! fechou.'); return; }
    if (d.k === 'st'){ if (L?.host === from) recv(d.pub, d.hand || [], d.drawn ?? null, d.ev); return; }
    if (d.k === 'hi'){ if (isHost()) onPeer(from); return; }
    if (isHost()) hostMsg(from, d);
  }
  function closed(msg){ L = null; H = null; S = null; hand = []; notified = false; V?.reset(); V?.hud(); tq.flagGame(open ? 'open' : false); if (msg) tq.toast(msg); }
  function onPeer(id){ if (!isHost()) return; tq.send(id, { t: 'g', k: 'lobby', L }); if (H) sendTo(id, null); }
  function onLeave(id){
    if (L?.host === id) return closed('O anfitrião saiu: a mesa de ZERA! fechou.');
    if (!isHost()) return;
    if (!H){ const n = L.seats.length; L.seats = L.seats.filter(s => s.id !== id); if (n !== L.seats.length) pushLobby(); return; }
    const p = H.players.find(p => p.id === id); if (!p || p.bot) return;
    p.bot = true; p.name += ' (bot)'; push({ type: 'replace', by: id });
  }

  /* ================= anfitrião: mesa ================= */
  function pushLobby(){ L.running = !!H; tq.broadcast({ t: 'g', k: 'lobby', L }); tq.flagGame(open ? 'open' : 'ping'); V?.hud(); }
  function openTable(){ L = { host: tq.id, hostName: tq.name, seats: [{ id: tq.id, name: tq.name }], opts: { stack: false }, running: false }; pushLobby(); }
  function hostMsg(from, d){
    if (d.k === 'sit'){ if (L.running || L.seats.length >= 8 || L.seats.some(s => s.id === from)) return; L.seats.push({ id: from, name: from === tq.id ? tq.name : tq.nameOf(from) }); return pushLobby(); }
    if (d.k === 'stand'){ if (L.running) return; L.seats = L.seats.filter(s => s.id !== from); return pushLobby(); }
    if (d.k === 'act' && H) act(from, d);
  }
  const host = {
    addBot(){ if (L.running || L.seats.length >= 8) return; const used = new Set(L.seats.map(s => s.name)); const name = BOTS.find(n => !used.has(n)) || 'Bot ' + (L.seats.length + 1); L.seats.push({ id: 'bot-' + Math.random().toString(36).slice(2, 8), name, bot: true }); pushLobby(); },
    kick(id){ if (L.running || id === tq.id) return; L.seats = L.seats.filter(s => s.id !== id); pushLobby(); },
    toggleStack(){ if (L.running) return; L.opts.stack = !L.opts.stack; pushLobby(); },
    start, again(){ if (H) start(); },
    lobby(){ H = null; S = null; hand = []; V?.reset(); L.running = false; L.seats = L.seats.filter(s => s.bot || s.id === tq.id || tq.peers().some(p => p.id === s.id)); pushLobby(); },
    close(){ tq.broadcast({ t: 'g', k: 'close' }); closed(); }
  };

  /* ================= anfitrião: regras ================= */
  const cur = () => H.players[H.turn];
  const nextIdx = (k = 1) => { const n = H.players.length; return (((H.turn + H.dir * k) % n) + n) % n; };
  const adv = (k = 1) => { H.turn = nextIdx(k); H.drawn = null; };
  const topCard = () => H.pile[H.pile.length - 1];
  function take(){
    if (!H.deck.length && H.pile.length > 1){ const top = H.pile.pop(); H.deck = shuffle(H.pile); H.pile = [top]; }
    return H.deck.shift();
  }
  function give(id, n){ const got = []; for (let i = 0; i < n; i++){ const c = take(); if (!c) break; H.hands[id].push(c); got.push(c); } if (H.hands[id].length > 2) H.called.delete(id); return got; }
  function start(){
    if (L.seats.length < 2) return;
    const deck = newDeck();
    H = { players: L.seats.map(s => ({ ...s })), hands: {}, deck, pile: [], color: null, dir: 1, turn: rnd(L.seats.length), phase: 'play', stack: 0, drawn: null,
      called: new Set(), exposed: null, pend: null, winner: null, wins: H?.wins || {}, seq: H?.seq || 0 };
    for (const p of H.players) H.hands[p.id] = deck.splice(0, 7);
    let top; while ((top = deck.shift()).v === '+4'){ deck.push(top); shuffle(deck); }
    H.pile.push(top); H.color = top.c === 'w' ? COLORS[rnd(4)] : top.c;
    if (top.v === 'skip') adv(1);
    else if (top.v === 'rev'){ if (H.players.length === 2) adv(1); else H.dir = -1; }
    else if (top.v === '+2'){ give(cur().id, 2); adv(1); }
    L.running = true; pushLobby(); push({ type: 'start' });
  }
  function act(from, m){
    if (!H || H.phase === 'over') return;
    const h = H.hands[from]; if (!h) return;
    if (m.a === 'catch'){
      const t = H.exposed; if (!t || t === from || H.hands[t].length !== 1) return;
      H.exposed = null; give(t, 2); return push({ type: 'caught', by: from, target: t });
    }
    if (m.a === 'last'){
      if (h.length > 2 || H.called.has(from)) return;
      H.called.add(from); if (H.exposed === from) H.exposed = null;
      return push({ type: 'last', by: from });
    }
    if (from !== cur().id) return;
    if (H.exposed && H.exposed !== from) H.exposed = null; /* o próximo agiu: não dá mais para pegar */
    if (H.phase === 'c4'){
      if (m.a !== 'accept' && m.a !== 'challenge') return;
      const { by, guilty } = H.pend; H.pend = null; H.phase = 'play';
      if (m.a === 'accept'){ give(from, 4); adv(1); return push({ type: 'accept', by: from, n: 4 }); }
      if (guilty){ give(by, 4); return push({ type: 'challenge', by: from, target: by, guilty: true }); }
      give(from, 6); adv(1); return push({ type: 'challenge', by: from, target: by, guilty: false });
    }
    if (m.a === 'play'){
      const i = h.findIndex(c => c.id === m.id); if (i < 0) return;
      const c = h[i];
      if (H.drawn != null && c.id !== H.drawn) return;
      if (!canPlay(c, topCard(), H.color, H.stack)) return;
      if (c.c === 'w' && !COLORS.includes(m.color)) return;
      /* +4 só é limpo quando não há carta da cor da mesa na mão: isso decide o desafio */
      const guilty = c.v === '+4' && h.some(x => x.id !== c.id && x.c === H.color);
      h.splice(i, 1); H.pile.push(c); H.color = c.c === 'w' ? m.color : c.c; H.drawn = null;
      const ev = { type: 'play', by: from, card: c, color: H.color };
      if (h.length === 1 && !H.called.has(from)) H.exposed = from;
      H.called.delete(from);
      if (!h.length){ H.phase = 'over'; H.winner = from; H.wins[from] = (H.wins[from] || 0) + 1; ev.win = true; return push(ev); }
      const n = H.players.length;
      if (c.v === 'skip'){ ev.target = H.players[nextIdx(1)].id; adv(2); }
      else if (c.v === 'rev'){ if (n === 2){ ev.target = H.players[nextIdx(1)].id; adv(2); } else { H.dir *= -1; adv(1); } }
      else if (c.v === '+2' || c.v === '+4'){
        ev.target = H.players[nextIdx(1)].id;
        if (L.opts.stack){ H.stack += c.v === '+2' ? 2 : 4; ev.stack = H.stack; adv(1); }
        else if (c.v === '+2'){ give(ev.target, 2); adv(2); }
        else { H.phase = 'c4'; H.pend = { by: from, target: ev.target, guilty }; adv(1); }
      }
      else adv(1);
      return push(ev);
    }
    if (m.a === 'draw'){
      if (H.stack > 0){ const n = H.stack; H.stack = 0; give(from, n); adv(1); return push({ type: 'draw', by: from, n, forced: true }); }
      if (H.drawn != null) return;
      const [c] = give(from, 1);
      if (c && canPlay(c, topCard(), H.color, 0)){ H.drawn = c.id; return push({ type: 'draw', by: from, n: 1 }); }
      adv(1); return push({ type: 'draw', by: from, n: c ? 1 : 0, passed: true });
    }
    if (m.a === 'pass' && H.drawn != null){ adv(1); return push({ type: 'pass', by: from }); }
  }
  function pub(){
    return { seq: ++H.seq, players: H.players.map(p => ({ id: p.id, name: p.name, bot: !!p.bot, count: H.hands[p.id].length, wins: H.wins[p.id] || 0 })),
      top: topCard(), color: H.color, dir: H.dir, turn: cur().id, deck: H.deck.length, phase: H.phase, stack: H.stack,
      pend: H.pend && { by: H.pend.by, target: H.pend.target }, exposed: H.exposed, winner: H.winner, opts: L.opts };
  }
  function sendTo(id, ev, P = pub()){ tq.send(id, { t: 'g', k: 'st', pub: P, hand: H.hands[id] || [], drawn: cur().id === id ? H.drawn : null, ev }); }
  function push(ev){
    const P = pub();
    for (const p of tq.peers()) sendTo(p.id, ev, P);
    recv(P, (H.hands[tq.id] || []).map(c => ({ ...c })), cur().id === tq.id ? H.drawn : null, ev);
    bots();
  }

  /* ================= bots ================= */
  const favColor = h => { const n = { a: 0, b: 0, c: 0, d: 0 }; h.forEach(c => { if (c.c in n) n[c.c]++; }); return COLORS.reduce((a, b) => n[b] > n[a] ? b : a, COLORS[rnd(4)]); };
  function bots(){
    clearTimeout(botT); clearTimeout(catchT);
    if (!H || H.phase === 'over') return;
    const ex = H.exposed, bl = H.players.filter(p => p.bot && p.id !== ex);
    if (ex && bl.length) catchT = setTimeout(() => { if (H?.exposed === ex && rnd(100) < 60) act(bl[rnd(bl.length)].id, { a: 'catch' }); }, 1300 + rnd(1700));
    if (cur().bot) botT = setTimeout(() => botMove(cur().id), 1000 + rnd(900));
  }
  function botMove(id){
    if (!H || H.phase === 'over' || cur().id !== id) return;
    const h = H.hands[id], top = topCard();
    if (H.phase === 'c4') return act(id, { a: rnd(100) < 22 ? 'challenge' : 'accept' });
    if (H.drawn != null){ const c = h.find(x => x.id === H.drawn); return c && canPlay(c, top, H.color, 0) ? act(id, { a: 'play', id: c.id, color: favColor(h.filter(x => x.id !== c.id)) }) : act(id, { a: 'pass' }); }
    let ok = h.filter(c => canPlay(c, top, H.color, H.stack));
    const honest = c => c.v !== '+4' || !h.some(x => x.id !== c.id && x.c === H.color) || rnd(100) < 15;
    ok = ok.filter(honest);
    if (!ok.length) return act(id, { a: 'draw' });
    const nextCount = H.hands[H.players[nextIdx(1)].id].length;
    const score = c => (c.c === 'w' ? -6 : 0) + (isAction(c) ? (nextCount <= 2 ? 9 : -1) : 0) + h.filter(x => x.c === c.c).length;
    ok.sort((a, b) => score(b) - score(a));
    const pick = ok[0];
    if (h.length === 2 && rnd(100) < 85) act(id, { a: 'last' });
    act(id, { a: 'play', id: pick.id, color: favColor(h.filter(x => x.id !== pick.id)) });
  }

  /* ================= todo mundo: estado recebido ================= */
  function recv(P, h, drawn, ev){
    S = P; hand = h; drawnId = drawn;
    if (ev?.type === 'start' && P.players.some(p => p.id === tq.id) && !open) toggle(true);
    V?.sync(ev);
  }
  const me = () => S?.players.find(p => p.id === tq.id);
  const myTurn = () => S && S.turn === tq.id && S.phase !== 'over';
  function playable(c){
    if (!myTurn() || S.phase !== 'play') return false;
    if (drawnId != null && c.id !== drawnId) return false;
    return canPlay(c, S.top, S.color, S.stack);
  }

  async function toggle(force){
    open = force ?? !open;
    if (open){
      if (!V){ try { V = await makeView(); } catch (e){ console.error(e); open = false; tq.toast('Não deu para abrir a mesa 3D neste navegador.'); return; } }
      V.show();
      if (L && !isHost()) tq.send(L.host, { t: 'g', k: 'hi' }); else if (!L) tq.broadcast({ t: 'g', k: 'hi' });
    } else V?.hide();
    tq.flagGame(open ? 'open' : (L ? 'ping' : false));
  }

  /* ================= mesa 3D ================= */
  async function makeView(){
    injectCss();
    const root = document.createElement('div'); root.id = 'zera';
    root.innerHTML = `<div class="zt-top"><div class="zt-logo">ZERA<b>!</b></div><div class="zt-info"><i class="zt-dot"></i><span class="zt-it"></span></div><div class="zt-sp"></div><button type="button" class="ghost zt-full">Tela cheia</button><button type="button" class="ghost zt-x">Fechar</button></div>
      <div class="zt-labels"></div><div class="zt-flash"></div><div class="zt-banner"></div><div class="zt-me"></div><div class="zt-bar"></div><div class="zt-panel hide"></div><div class="zt-colors hide"><div class="box"><b>Escolha a cor</b><div class="row"></div></div></div>`;
    tq.stage.append(root);
    const q = s => root.querySelector(s);
    q('.zt-x').onclick = () => toggle(false);
    q('.zt-full').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen()).catch(() => {});
    await document.fonts.load('900 100px Archivo').catch(() => {});

    const renderer = new THREE.WebGPURenderer({ antialias: true });
    await renderer.init();
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    root.prepend(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0b0d0c'); scene.fog = new THREE.Fog('#0b0d0c', 16, 30);
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
    const CAM = new THREE.Vector3(0, 10.2, 8.4), LOOK = new THREE.Vector3(0, 0, 0.9);
    scene.add(new THREE.HemisphereLight('#d6dcff', '#1a1410', 0.55));
    const key = new THREE.DirectionalLight('#fff4e2', 2.4); key.position.set(3, 11, 5); key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048); Object.assign(key.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 1, far: 30 }); key.shadow.bias = -0.0005;
    scene.add(key);
    const mood = new THREE.PointLight('#ffffff', 26, 13, 1.6); mood.position.set(0, 2.6, 0.4); scene.add(mood);
    const moodColor = new THREE.Color('#ffffff');

    /* mesa: feltro escuro com vinheta e borda */
    const felt = canvasTex(1024, 1024, g => {
      const gr = g.createRadialGradient(512, 512, 40, 512, 512, 520); gr.addColorStop(0, '#1d3b36'); gr.addColorStop(1, '#0c1a18');
      g.fillStyle = gr; g.fillRect(0, 0, 1024, 1024);
      for (let i = 0; i < 9000; i++){ g.fillStyle = `rgba(255,255,255,${Math.random() * 0.025})`; g.fillRect(Math.random() * 1024, Math.random() * 1024, 1.4, 1.4); }
      g.strokeStyle = 'rgba(255,255,255,.06)'; g.lineWidth = 3; g.beginPath(); g.arc(512, 512, 300, 0, Math.PI * 2); g.stroke();
      g.save(); g.translate(512, 512); g.font = '900 54px Archivo, sans-serif'; g.fillStyle = 'rgba(255,255,255,.05)'; g.textAlign = 'center';
      for (let i = 0; i < 4; i++){ g.rotate(Math.PI / 2); g.fillText('ZERA!', 0, -330); } g.restore();
    });
    const table = new THREE.Mesh(new THREE.CylinderGeometry(6.6, 6.4, 0.4, 96), [new THREE.MeshStandardMaterial({ color: '#1c1714', roughness: 0.6 }), new THREE.MeshStandardMaterial({ map: felt, roughness: 0.95 }), new THREE.MeshStandardMaterial({ color: '#111' })]);
    table.position.y = -0.2; table.receiveShadow = true; scene.add(table);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(6.6, 0.2, 18, 128), new THREE.MeshStandardMaterial({ color: '#2b211b', roughness: 0.45, metalness: 0.1 }));
    rim.rotation.x = Math.PI / 2; scene.add(rim);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ color: '#08090a', roughness: 1 }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -3; floor.receiveShadow = true; scene.add(floor);

    /* setas do sentido do jogo girando em volta da pilha */
    const dirG = new THREE.Group(); scene.add(dirG);
    const arrowMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.22 });
    for (let i = 0; i < 3; i++){
      const a = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.42, 3), arrowMat);
      const ang = i * Math.PI * 2 / 3; a.position.set(Math.cos(ang) * 2.55, 0.03, Math.sin(ang) * 2.0);
      a.rotation.set(Math.PI / 2, 0, -ang); dirG.add(a);
    }
    let spin = 0;

    /* onda de choque quando muda a cor */
    const wave = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 96), new THREE.MeshBasicMaterial({ color: '#fff', transparent: true, opacity: 0, depthWrite: false }));
    wave.rotation.x = -Math.PI / 2; wave.position.y = 0.04; scene.add(wave); let waveT = 9;

    /* confete da vitória */
    const CN = 480, conf = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.09, 0.16), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), CN);
    conf.frustumCulled = false; conf.visible = false; scene.add(conf);
    const cp = [], cv = [], cr = [], tmpO = new THREE.Object3D(), pal = ['#F2542D', '#1FA9A4', '#F5B700', '#7B5CD6', '#ffffff'].map(c => new THREE.Color(c));
    for (let i = 0; i < CN; i++){ cp.push(new THREE.Vector3()); cv.push(new THREE.Vector3()); cr.push(new THREE.Vector3()); conf.setColorAt(i, pal[i % pal.length]); }
    let confT = 99;
    function confetti(at){
      confT = 0; conf.visible = true;
      for (let i = 0; i < CN; i++){
        cp[i].set(at.x + (Math.random() - .5) * .6, 0.4, at.z + (Math.random() - .5) * .6);
        const a = Math.random() * Math.PI * 2, s = 2 + Math.random() * 5;
        cv[i].set(Math.cos(a) * s, 5 + Math.random() * 7, Math.sin(a) * s);
        cr[i].set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      }
    }

    /* cartas */
    const CW = 1, CH = 1.5;
    const shape = new THREE.Shape(); { const w = CW / 2, h = CH / 2, r = 0.1;
      shape.moveTo(-w + r, -h); shape.lineTo(w - r, -h); shape.quadraticCurveTo(w, -h, w, -h + r); shape.lineTo(w, h - r); shape.quadraticCurveTo(w, h, w - r, h);
      shape.lineTo(-w + r, h); shape.quadraticCurveTo(-w, h, -w, h - r); shape.lineTo(-w, -h + r); shape.quadraticCurveTo(-w, -h, -w + r, -h); }
    const cardGeo = new THREE.ShapeGeometry(shape, 6);
    { const p = cardGeo.attributes.position, uv = cardGeo.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / CW + .5, p.getY(i) / CH + .5); }
    const texCache = new Map();
    const backTex = canvasTex(320, 480, g => {
      rr(g, 0, 0, 320, 480, 30, '#f1eee8'); rr(g, 12, 12, 296, 456, 22, '#161616');
      g.save(); g.beginPath(); g.roundRect(12, 12, 296, 456, 22); g.clip();
      g.strokeStyle = 'rgba(255,255,255,.05)'; g.lineWidth = 10; for (let i = -480; i < 480; i += 34){ g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 480, 480); g.stroke(); }
      g.translate(160, 240); g.rotate(-0.35);
      COLORS.forEach((c, i) => { g.fillStyle = CI[c].hex; g.beginPath(); g.arc(-66 + i * 44, 62, 13, 0, Math.PI * 2); g.fill(); });
      g.font = '900 92px Archivo, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#f1eee8'; g.fillText('ZERA!', 0, -12);
      g.restore();
    });
    function faceTex(c){
      const k = c.c + c.v; if (texCache.has(k)) return texCache.get(k);
      const t = canvasTex(320, 480, g => {
        const col = c.c === 'w' ? '#141414' : CI[c.c].hex;
        rr(g, 0, 0, 320, 480, 30, '#f1eee8'); rr(g, 12, 12, 296, 456, 22, col);
        g.save(); g.beginPath(); g.roundRect(12, 12, 296, 456, 22); g.clip();
        g.fillStyle = 'rgba(255,255,255,.07)'; for (let i = -480; i < 480; i += 56){ g.beginPath(); g.moveTo(i, 480); g.lineTo(i + 28, 480); g.lineTo(i + 508, 0); g.lineTo(i + 480, 0); g.fill(); }
        g.fillStyle = 'rgba(0,0,0,.22)'; g.beginPath(); g.arc(160, 240, 118, 0, Math.PI * 2); g.fill();
        g.restore();
        glyph(g, c, 160, 244, 150);
        glyph(g, c, 52, 64, 46); g.save(); g.translate(268, 416); g.rotate(Math.PI); glyph(g, c, 0, 0, 46); g.restore();
      });
      texCache.set(k, t); return t;
    }
    function glyph(g, c, x, y, s){
      g.save(); g.translate(x, y); g.lineJoin = 'round'; g.lineCap = 'round';
      const txt = t => { g.font = `900 ${s * (t.length > 1 ? .78 : 1)}px Archivo, Arial Black, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = s * .09; g.strokeStyle = 'rgba(0,0,0,.45)'; g.strokeText(t, 0, s * .04); g.fillStyle = '#fff'; g.fillText(t, 0, s * .04); };
      const pie = r => COLORS.forEach((cc, i) => { g.fillStyle = CI[cc].hex; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, r, i * Math.PI / 2 - Math.PI / 4, (i + 1) * Math.PI / 2 - Math.PI / 4 - .08); g.closePath(); g.fill(); });
      if (/^\d$/.test(c.v) || c.v === '+2') txt(c.v);
      else if (c.v === 'skip'){ g.strokeStyle = '#fff'; g.lineWidth = s * .13; g.beginPath(); g.arc(0, 0, s * .36, 0, Math.PI * 2); g.stroke(); g.beginPath(); g.moveTo(-s * .25, s * .25); g.lineTo(s * .25, -s * .25); g.stroke(); }
      else if (c.v === 'rev'){
        g.strokeStyle = '#fff'; g.fillStyle = '#fff'; g.lineWidth = s * .11;
        for (const d of [1, -1]){ g.save(); g.scale(d, d); g.beginPath(); g.arc(0, 0, s * .32, Math.PI * 1.05, Math.PI * 1.75); g.stroke();
          const ax = Math.cos(Math.PI * 1.75) * s * .32, ay = Math.sin(Math.PI * 1.75) * s * .32; g.beginPath(); g.moveTo(ax + s * .16, ay - s * .02); g.lineTo(ax - s * .06, ay - s * .14); g.lineTo(ax - s * .02, ay + s * .14); g.fill(); g.restore(); }
      }
      else if (c.v === 'wild') pie(s * .42);
      else if (c.v === '+4'){ pie(s * .42); txt('+4'); }
      g.restore();
    }
    const disposeObj = o => { scene.remove(o); o.traverse(m => m.material?.dispose?.()); };
    function makeCard(c){
      const g = new THREE.Group();
      const front = new THREE.Mesh(cardGeo, new THREE.MeshStandardMaterial({ map: c ? faceTex(c) : backTex, roughness: 0.38, metalness: 0.02 }));
      const back = new THREE.Mesh(cardGeo, new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.5 }));
      back.rotation.y = Math.PI; back.position.z = -0.004;
      front.castShadow = back.castShadow = true;
      g.add(front, back);
      g.userData = { card: c, bp: new THREE.Vector3(), tp: new THREE.Vector3(), tq: new THREE.Quaternion(), ts: 1, air: 0, dim: 1, glow: 0 };
      scene.add(g); return g;
    }
    const tmp = new THREE.Object3D();
    const qFace = (up, yaw = 0, roll = 0) => { tmp.rotation.set(0, 0, 0); tmp.rotateY(yaw); tmp.rotateX(up ? -Math.PI / 2 : Math.PI / 2); tmp.rotateZ(roll); return tmp.quaternion.clone(); };
    const DECK = new THREE.Vector3(-0.9, 0, 0.35), PILE = new THREE.Vector3(0.9, 0, 0.35);
    function place(o, pos, quat, opts = {}){ const u = o.userData; u.bp.copy(pos); o.position.copy(pos); o.quaternion.copy(quat); u.tp.copy(pos); u.tq.copy(quat); if (opts.air) u.air = opts.air; }
    function spawn(c, from, fromQ, air = 1){ const o = makeCard(c); place(o, from, fromQ); o.userData.air = air; return o; }

    /* monte de compra */
    const deckObjs = []; for (let i = 0; i < 6; i++){ const o = makeCard(null); place(o, DECK.clone().setY(0.012 + i * 0.012), qFace(false, 0, (Math.random() - .5) * .08)); deckObjs.push(o); }
    const handObjs = new Map(), backs = new Map(); let pileObjs = [], seats = [];

    function seatPos(rel, n){ const a = Math.PI / 2 + rel / n * Math.PI * 2; return { a, p: new THREE.Vector3(Math.cos(a) * 5.1, 0, Math.sin(a) * 3.5) }; }
    function toPile(o, c){
      o.userData.card = c;
      const i = Math.min(pileObjs.length, 8);
      o.userData.tp.copy(PILE).add(new THREE.Vector3((Math.random() - .5) * .25, 0.015 + i * 0.006, (Math.random() - .5) * .25));
      o.userData.tq.copy(qFace(true, 0, (Math.random() - .5) * .7)); o.userData.air = 1.2; o.userData.ts = 1; o.userData.dim = 1; o.userData.glow = 0;
      pileObjs.push(o);
      if (pileObjs.length > 10) disposeObj(pileObjs.shift());
    }

    /* ---------- sincroniza o 3D com o estado do anfitrião ---------- */
    function sync(ev){
      if (!S){ reset(); hud(); return; }
      const n = S.players.length, mi = S.players.findIndex(p => p.id === tq.id), base = mi < 0 ? 0 : mi;
      seats = S.players.map((p, i) => ({ ...p, rel: (i - base + n) % n, ...seatPos((i - base + n) % n, n) }));
      const ids = new Set(hand.map(c => c.id));
      for (const [id, o] of handObjs) if (!ids.has(id)){ handObjs.delete(id); if (ev?.type === 'play' && ev.card.id === id) toPile(o, ev.card); else disposeObj(o); }
      for (const c of hand) if (!handObjs.has(c.id)) handObjs.set(c.id, spawn(c, DECK.clone().setY(0.1), qFace(false)));
      for (const s of seats){
        if (s.id === tq.id) continue;
        const arr = backs.get(s.id) || []; backs.set(s.id, arr);
        if (ev?.type === 'play' && ev.by === s.id && arr.length){ const b = arr.pop(); const o = spawn(ev.card, b.position, b.quaternion); disposeObj(b); toPile(o, ev.card); }
        const want = Math.min(s.count, 16);
        while (arr.length < want) arr.push(spawn(null, DECK.clone().setY(0.1), qFace(false)));
        while (arr.length > want) disposeObj(arr.pop());
      }
      for (const [id, arr] of backs) if (!seats.some(s => s.id === id && id !== tq.id)){ arr.forEach(disposeObj); backs.delete(id); }
      if (S.top && pileObjs.at(-1)?.userData.card?.id !== S.top.id){ const o = spawn(S.top, PILE.clone().setY(2), qFace(true), 0); toPile(o, S.top); }
      deckObjs.forEach((o, i) => { o.visible = i < Math.ceil(Math.min(S.deck, 60) / 10); });
      moodColor.set(S.color ? CI[S.color].hex : '#ffffff');
      effects(ev); hud();
    }
    function reset(){
      for (const o of handObjs.values()) disposeObj(o); handObjs.clear();
      for (const arr of backs.values()) arr.forEach(disposeObj); backs.clear();
      pileObjs.forEach(disposeObj); pileObjs = []; seats = [];
      moodColor.set('#ffffff'); q('.zt-labels').innerHTML = '';
    }

    /* ---------- posição alvo de cada carta ---------- */
    let hovered = null;
    const camQ = new THREE.Quaternion();
    function layout(){
      const mine = hand.map(c => handObjs.get(c.id)).filter(Boolean), n = mine.length;
      const spread = Math.min(0.82, 6.6 / Math.max(n, 1));
      mine.forEach((o, i) => {
        const u = o.userData, x = (i - (n - 1) / 2) * spread, ok = playable(u.card), hov = hovered === u.card.id;
        u.tp.set(x, 3.15 + (ok ? 0.14 : 0) + (hov ? 0.32 : 0) - Math.abs(x) * 0.035, 5.25 + i * 0.004 + (hov ? 0.25 : 0));
        tmp.quaternion.copy(camQ); tmp.rotateZ(-x * 0.04); u.tq.copy(tmp.quaternion);
        u.ts = hov ? 1.1 : 1; u.dim = myTurn() && !ok ? 0.42 : 1; u.glow = ok ? 0.08 : 0;
      });
      for (const s of seats){
        const arr = backs.get(s.id); if (!arr) continue; const m = arr.length;
        const tan = new THREE.Vector3(-Math.sin(s.a), 0, Math.cos(s.a)), yaw = Math.atan2(-s.p.x, -s.p.z);
        arr.forEach((o, j) => {
          const u = o.userData; u.tp.copy(s.p).multiplyScalar(0.86).addScaledVector(tan, (j - (m - 1) / 2) * 0.2).setY(0.02 + j * 0.003);
          u.tq.copy(qFace(false, yaw, 0)); u.ts = 0.62;
        });
      }
    }

    /* ---------- clique e mira ---------- */
    const ray = new THREE.Raycaster(), ptr = new THREE.Vector2(); let canvasRect;
    function pick(e){
      canvasRect = renderer.domElement.getBoundingClientRect();
      ptr.set((e.clientX - canvasRect.left) / canvasRect.width * 2 - 1, -(e.clientY - canvasRect.top) / canvasRect.height * 2 + 1);
      ray.setFromCamera(ptr, camera);
      const hit = ray.intersectObjects([...handObjs.values()], true)[0];
      if (hit) return { card: hit.object.parent.userData.card };
      if (ray.intersectObjects(deckObjs.filter(o => o.visible), true).length) return { deck: true };
      return null;
    }
    renderer.domElement.addEventListener('pointermove', e => {
      const h = pick(e); hovered = h?.card?.id ?? null;
      renderer.domElement.style.cursor = (h?.card && playable(h.card)) || (h?.deck && canDraw()) ? 'pointer' : 'default';
    });
    renderer.domElement.addEventListener('pointerleave', () => { hovered = null; });
    renderer.domElement.addEventListener('click', e => {
      const h = pick(e); if (!h) return;
      if (h.deck && canDraw()) return toHost({ k: 'act', a: 'draw' });
      if (h.card && playable(h.card)){
        if (h.card.c === 'w') return chooseColor(color => toHost({ k: 'act', a: 'play', id: h.card.id, color }));
        toHost({ k: 'act', a: 'play', id: h.card.id });
      }
    });
    const canDraw = () => myTurn() && S.phase === 'play' && drawnId == null;
    function chooseColor(cb){
      const box = q('.zt-colors'), row = box.querySelector('.row');
      row.innerHTML = COLORS.map(c => `<button type="button" data-c="${c}" style="background:${CI[c].hex}">${CI[c].name}</button>`).join('') ;
      box.classList.remove('hide');
      box.onclick = e => { const c = e.target.closest('button')?.dataset.c; box.classList.add('hide'); if (c) cb(c); };
    }

    /* ---------- efeitos ---------- */
    let shake = 0;
    function banner(t, color = '#fff'){ const b = q('.zt-banner'); b.textContent = t; b.style.color = color; b.classList.remove('go'); void b.offsetWidth; b.classList.add('go'); }
    function flash(){ const f = q('.zt-flash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go'); }
    function stamp(id, t, color){
      const s = seats.find(x => x.id === id); const at = id === tq.id ? new THREE.Vector3(0, 1.6, 4.4) : s ? s.p.clone().multiplyScalar(0.8).setY(0.6) : PILE;
      const p = toScreen(at), el = document.createElement('div'); el.className = 'zt-stamp'; el.textContent = t; el.style.color = color;
      el.style.left = p.x + 'px'; el.style.top = p.y + 'px'; root.append(el); setTimeout(() => el.remove(), 1500);
    }
    function hit(n){ shake = 0.55; flash(); banner(`+${n} pra você!`, '#ff6b6b'); sfx('hit'); }
    const nm = id => id === tq.id ? 'Você' : nameOf(id);
    function effects(ev){
      if (!ev) return;
      const meId = tq.id;
      if (ev.type === 'start'){ banner('Embaralhando…'); sfx('deal'); return; }
      if (ev.type === 'play'){
        sfx('card');
        if (ev.win) return victory(ev.by);
        const c = ev.card;
        if (c.c === 'w'){ waveT = 0; wave.material.color.set(CI[ev.color].hex); if (c.v === 'wild') banner(`Cor: ${CI[ev.color].name}`, CI[ev.color].hex); sfx('whoosh'); }
        if (c.v === 'skip'){ stamp(ev.target, 'BLOQUEADO', '#ff6b6b'); if (ev.target === meId) banner('Você perdeu a vez', '#ff6b6b'); }
        if (c.v === 'rev'){ spin = S.players.length === 2 ? 0 : 6; banner(S.players.length === 2 ? `${nm(ev.target)} perdeu a vez` : 'Inverteu!'); if (S.players.length === 2) stamp(ev.target, 'BLOQUEADO', '#ff6b6b'); }
        if (c.v === '+2' || c.v === '+4'){
          if (ev.stack) banner(`+${ev.stack} acumulado! ${ev.target === meId ? 'Sua vez de responder' : nm(ev.target) + ' se vira'}`, '#F5B700');
          else if (c.v === '+2'){ if (ev.target === meId) hit(2); else { banner(`${nm(ev.target)} compra 2`); stamp(ev.target, '+2', '#ff6b6b'); } }
          else { banner(`+4 em ${ev.target === meId ? 'você' : nm(ev.target)}!`, CI[ev.color].hex); if (ev.target === meId){ shake = 0.3; sfx('hit'); } }
        }
        return;
      }
      if (ev.type === 'accept'){ if (ev.by === meId) hit(4); else stamp(ev.by, '+4', '#ff6b6b'); return; }
      if (ev.type === 'challenge'){
        banner('Desafio!', '#F5B700'); sfx('drum');
        setTimeout(() => {
          if (ev.guilty){ stamp(ev.target, 'BLEFOU!', '#ff6b6b'); banner(`${nm(ev.target)} blefou! Compra 4`, '#ff6b6b'); if (ev.target === meId){ shake = .6; flash(); sfx('hit'); } else sfx('yay'); }
          else { stamp(ev.by, 'ERA LIMPO', '#7ad1a0'); banner(`Era limpo! ${nm(ev.by)} compra 6`, '#7ad1a0'); if (ev.by === meId){ shake = .7; flash(); sfx('hit'); } }
        }, 950);
        return;
      }
      if (ev.type === 'caught'){ stamp(ev.target, 'PEGOU!', '#ff6b6b'); banner(`${nm(ev.by)} pegou ${ev.target === meId ? 'você' : nm(ev.target)}: +2`, '#ff6b6b'); if (ev.target === meId){ shake = .5; flash(); sfx('hit'); } else sfx('yay'); return; }
      if (ev.type === 'last'){ stamp(ev.by, 'ÚLTIMA!', '#F5B700'); sfx('last'); return; }
      if (ev.type === 'draw'){ if (ev.forced){ if (ev.by === meId) hit(ev.n); else banner(`${nm(ev.by)} comprou ${ev.n}`); } else sfx('card'); return; }
      if (ev.type === 'replace'){ banner(`${nameOf(ev.by).replace(' (bot)', '')} saiu, um bot assumiu`); return; }
    }
    let lastTurn = null, celebrateUntil = 0;
    function victory(id){
      const s = seats.find(x => x.id === id); confetti(id === tq.id ? new THREE.Vector3(0, 0, 3) : s ? s.p : PILE);
      moodColor.set('#ffffff'); shake = 0.25; sfx('win');
      celebrateUntil = performance.now() + 2600; setTimeout(hud, 2700);
      banner(id === tq.id ? 'VOCÊ ZEROU!' : `${nameOf(id)} zerou!`, id === tq.id ? '#F5B700' : '#fff');
    }

    /* ---------- painel, rótulos e botões ---------- */
    function hud(){
      const panel = q('.zt-panel'), bar = q('.zt-bar'), it = q('.zt-it'), dot = q('.zt-dot'), mePanel = q('.zt-me');
      const sitting = !!L?.seats.some(s => s.id === tq.id);
      /* painel: mesa / fim da rodada */
      let html = '';
      if (!L) html = `<h2>ZERA<b>!</b></h2><p>Jogo de cartas de descarte, para 2 a 8 pessoas. Zere a mão antes de todo mundo.</p><div class="row"><button type="button" class="zt-btn hot" data-a="open">Abrir mesa</button></div>`;
      else if (!S){
        const seatsHtml = L.seats.map(s => `<li><span>${esc(s.name)}${s.id === L.host ? ' <small>anfitrião</small>' : ''}</span>${isHost() && s.id !== tq.id ? `<button type="button" class="zt-mini" data-kick="${esc(s.id)}">Tirar</button>` : ''}</li>`).join('');
        html = `<h2>ZERA<b>!</b></h2><p>${L.seats.length} na mesa${L.opts.stack ? ' · acumular +2/+4 ligado' : ''}</p><ul>${seatsHtml}</ul><div class="row">`
          + (sitting ? (isHost() ? '' : `<button type="button" class="zt-btn" data-a="stand">Levantar</button>`) : `<button type="button" class="zt-btn hot" data-a="sit">Sentar</button>`)
          + (isHost() ? `<button type="button" class="zt-btn" data-a="bot">+ Bot</button><button type="button" class="zt-btn" data-a="stack">${L.opts.stack ? 'Acumular: sim' : 'Acumular: não'}</button><button type="button" class="zt-btn hot" data-a="start" ${L.seats.length < 2 ? 'disabled' : ''}>Começar</button>` : `</div><p style="margin:14px 0 0">Esperando ${esc(L.hostName)} começar.</p><div class="row">`)
          + `</div>` + (isHost() ? `<p style="margin:14px 0 0"><button type="button" class="zt-mini" data-a="close">Fechar mesa</button></p>` : '');
      }
      else if (S.phase === 'over' && performance.now() >= celebrateUntil){
        const w = S.winner, rank = [...S.players].sort((a, b) => b.wins - a.wins).map(p => `<li><span>${esc(p.name)}</span><span class="zt-num">${p.wins} ${p.wins === 1 ? 'vitória' : 'vitórias'}</span></li>`).join('');
        html = `<div class="zt-win"><h2>${w === tq.id ? 'VOCÊ ZEROU!' : esc(nameOf(w)) + ' zerou!'}</h2></div><ul>${rank}</ul><div class="row">${isHost() ? `<button type="button" class="zt-btn hot" data-a="again">Nova rodada</button><button type="button" class="zt-btn" data-a="lobby">Voltar à mesa</button>` : `<p>Esperando ${esc(L.hostName)}.</p>`}</div>`;
      }
      panel.innerHTML = html; panel.classList.toggle('hide', !html);
      panel.onclick = e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.kick) return host.kick(b.dataset.kick);
        const a = b.dataset.a;
        if (a === 'open') openTable(); if (a === 'sit') toHost({ k: 'sit' }); if (a === 'stand') toHost({ k: 'stand' });
        if (a === 'bot') host.addBot(); if (a === 'stack') host.toggleStack(); if (a === 'start') host.start();
        if (a === 'again') host.again(); if (a === 'lobby') host.lobby(); if (a === 'close') host.close();
      };
      /* topo */
      if (S && S.phase !== 'over'){ dot.style.color = dot.style.background = S.color ? CI[S.color].hex : '#fff'; it.textContent = `${S.color ? CI[S.color].name : ''} · ${S.dir === 1 ? 'sentido horário' : 'sentido anti-horário'} · ${S.deck} no monte`; dot.style.display = ''; }
      else { it.textContent = L ? (S ? 'Fim da rodada' : 'Mesa aberta') : ''; dot.style.display = 'none'; }
      /* rótulos dos lugares */
      const lab = q('.zt-labels');
      lab.innerHTML = S && S.phase !== 'over' ? seats.filter(s => s.id !== tq.id).map(s => `<div class="zt-seat${S.turn === s.id ? ' turn' : ''}" data-id="${esc(s.id)}"><div class="nm">${esc(s.name)}<span class="cnt">${s.count}</span>${s.wins ? `<span class="cnt">★${s.wins}</span>` : ''}</div>${s.count === 1 && S.exposed !== s.id ? '<span class="badge">ÚLTIMA!</span>' : ''}${S.exposed === s.id && me() ? `<button type="button" class="zt-btn bad zt-catch" data-id="${esc(s.id)}">Pegar!</button>` : ''}</div>`).join('') : '';
      lab.querySelectorAll('.zt-catch').forEach(b => b.onclick = () => toHost({ k: 'act', a: 'catch' }));
      /* eu */
      const m = me();
      mePanel.innerHTML = m && S.phase !== 'over' ? `<div class="zt-seat-me${S.turn === tq.id ? ' turn' : ''}"><b>Você</b><span class="cnt">${m.count} ${m.count === 1 ? 'carta' : 'cartas'}</span>${m.wins ? `<span class="cnt">★${m.wins}</span>` : ''}</div>` : '';
      /* barra de ações */
      let st = '', btns = '';
      if (S && S.phase !== 'over'){
        const turnName = nameOf(S.turn);
        if (S.phase === 'c4' && S.pend?.target === tq.id){ st = `${esc(nameOf(S.pend.by))} jogou +4 em você`; btns = `<button type="button" class="zt-btn" data-a="accept">Aceitar +4</button><button type="button" class="zt-btn bad" data-a="challenge">Desafiar</button>`; }
        else if (S.phase === 'c4') st = `${esc(nameOf(S.pend.target))} decide: aceitar ou desafiar o +4`;
        else if (myTurn()){
          const any = hand.some(playable);
          st = S.stack ? `+${S.stack} acumulado: responda ou compre` : drawnId != null ? 'Jogue a carta que comprou ou passe' : any ? 'Sua vez' : 'Sua vez: nada serve, compre do monte';
          if (S.stack) btns += `<button type="button" class="zt-btn bad" data-a="draw">Comprar ${S.stack}</button>`;
          else if (drawnId != null) btns += `<button type="button" class="zt-btn" data-a="pass">Passar</button>`;
          else if (!any) btns += `<button type="button" class="zt-btn hot" data-a="draw">Comprar</button>`;
        }
        else st = m ? `Vez de ${esc(turnName)}` : `Assistindo · vez de ${esc(turnName)}`;
        if (m && ((m.count === 2 && myTurn() && S.phase === 'play') || S.exposed === tq.id) && !calledLocal) btns += `<button type="button" class="zt-btn last" data-a="last">ÚLTIMA!</button>`;
      }
      bar.innerHTML = (st ? `<span class="st">${st}</span>` : '') + btns;
      bar.onclick = e => {
        const a = e.target.closest('button')?.dataset.a; if (!a) return;
        if (a === 'last') calledLocal = true;
        toHost({ k: 'act', a });
      };
      if (S?.turn !== lastTurn){ lastTurn = S?.turn; if (myTurn()) sfx('turn'); calledLocal = false; }
      if (m && m.count > 2) calledLocal = false;
    }
    let calledLocal = false;

    /* ---------- sons (gerados na hora) ---------- */
    function sfx(kind){
      const ac = tq.audio(); if (!ac || tq.deaf) return;
      const t = ac.currentTime, out = ac.createGain(); out.gain.value = 0.5; out.connect(ac.destination);
      const tone = (f, at, dur, type = 'sine', vol = .12, f2) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f, t + at); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + at + dur); g.gain.setValueAtTime(0, t + at); g.gain.linearRampToValueAtTime(vol, t + at + .01); g.gain.exponentialRampToValueAtTime(.0001, t + at + dur); o.connect(g); g.connect(out); o.start(t + at); o.stop(t + at + dur + .05); };
      const noise = (at, dur, vol = .2, freq = 2400) => { const b = ac.createBuffer(1, ac.sampleRate * dur, ac.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2; const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); f.type = 'bandpass'; f.frequency.value = freq; g.gain.value = vol; s.buffer = b; s.connect(f); f.connect(g); g.connect(out); s.start(t + at); };
      if (kind === 'card') noise(0, .09, .35, 3000);
      if (kind === 'deal') for (let i = 0; i < 6; i++) noise(i * .07, .08, .3, 2800);
      if (kind === 'whoosh') noise(0, .45, .25, 900);
      if (kind === 'hit'){ tone(180, 0, .45, 'sine', .3, 50); noise(0, .2, .3, 400); }
      if (kind === 'turn'){ tone(660, 0, .12); tone(990, .09, .18); }
      if (kind === 'last'){ tone(523, 0, .1, 'square', .05); tone(784, .08, .16, 'square', .05); }
      if (kind === 'drum') for (let i = 0; i < 8; i++) noise(i * .1, .07, .2 + i * .03, 300);
      if (kind === 'yay'){ tone(523, 0, .12); tone(659, .1, .12); tone(784, .2, .22); }
      if (kind === 'win') [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, i * .11, .26, 'triangle', .1));
    }

    /* ---------- laço de desenho ---------- */
    const v3 = new THREE.Vector3();
    function toScreen(p){ v3.copy(p).project(camera); const r = renderer.domElement.getBoundingClientRect(), rr2 = root.getBoundingClientRect(); return { x: (v3.x + 1) / 2 * r.width + r.left - rr2.left, y: (1 - v3.y) / 2 * r.height + r.top - rr2.top }; }
    const ro = new ResizeObserver(() => {
      const w = root.clientWidth, h = root.clientHeight; if (!w || !h) return;
      renderer.setSize(w, h, false); camera.aspect = w / h;
      const far = w / h < 1.25 ? 1 + (1.25 - w / h) * 0.9 : 1;
      CAM.set(0, 10.2 * far, 8.4 * far); camera.updateProjectionMatrix();
    });
    ro.observe(root);
    const clock = new THREE.Clock();
    function frame(){
      const dt = Math.min(clock.getDelta(), 0.05), k = 1 - Math.exp(-dt * 10);
      camera.position.copy(CAM); if (shake > 0){ shake = Math.max(0, shake - dt); camera.position.x += (Math.random() - .5) * shake * .6; camera.position.y += (Math.random() - .5) * shake * .6; }
      camera.lookAt(LOOK); camQ.copy(camera.quaternion);
      layout();
      const all = [...handObjs.values(), ...pileObjs, ...[...backs.values()].flat()];
      for (const o of all){
        const u = o.userData; u.bp.lerp(u.tp, k); o.quaternion.slerp(u.tq, k);
        u.air *= Math.exp(-dt * 3.2); o.position.copy(u.bp); o.position.y += u.air * 1.3;
        const s = o.scale.x + (u.ts - o.scale.x) * k; o.scale.setScalar(s);
        const fm = o.children[0].material; fm.color.setScalar(fm.color.r + (u.dim - fm.color.r) * k); fm.emissive?.setScalar(u.glow);
      }
      /* luz ambiente puxa para a cor da mesa */
      mood.color.lerp(moodColor, k * 0.5);
      spin *= Math.exp(-dt * 1.5); dirG.rotation.y -= (S?.dir || 1) * dt * (0.35 + spin);
      if (waveT < 1.2){ waveT += dt; const p = waveT / 1.2; wave.scale.setScalar(0.5 + p * 7); wave.material.opacity = (1 - p) * 0.8; }
      if (confT < 5){
        confT += dt;
        for (let i = 0; i < CN; i++){
          cv[i].y -= 9.8 * dt; cv[i].multiplyScalar(1 - dt * 0.8); cp[i].addScaledVector(cv[i], dt);
          if (cp[i].y < 0.02){ cp[i].y = 0.02; cv[i].set(0, 0, 0); }
          tmpO.position.copy(cp[i]); tmpO.rotation.set(cr[i].x * confT * 3, cr[i].y * confT * 3, cr[i].z); tmpO.updateMatrix(); conf.setMatrixAt(i, tmpO.matrix);
        }
        conf.instanceMatrix.needsUpdate = true;
      } else conf.visible = false;
      /* rótulos seguem os lugares */
      q('.zt-labels').querySelectorAll('.zt-seat').forEach(el => { const s = seats.find(x => x.id === el.dataset.id); if (!s) return; const p = toScreen(s.p.clone().multiplyScalar(1.02).setY(0.3)); el.style.left = p.x + 'px'; el.style.top = p.y + 'px'; });
      renderer.render(scene, camera);
    }

    reset(); hud();
    return {
      show(){ root.classList.remove('hide'); clock.getDelta(); renderer.setAnimationLoop(frame); sync(null); },
      hide(){ root.classList.add('hide'); renderer.setAnimationLoop(null); },
      sync, hud, reset
    };
  }

  /* para testes: só enxerga e joga a própria mão, igual a quem clica */
  window.zeraTeste = { estado: () => ({ S, hand, drawnId }), jogar: m => toHost({ k: 'act', ...m }), pode: c => playable(c) };
  return { onMsg, onLeave, onPeer, toggle, get open(){ return open; } };
}

/* ---------- utilidades ---------- */
function esc(s){ return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function rr(g, x, y, w, h, r, fill){ g.fillStyle = fill; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); }
function canvasTex(w, h, draw){
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'));
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
function injectCss(){
  if (document.getElementById('zera-css')) return;
  const s = document.createElement('style'); s.id = 'zera-css';
  s.textContent = `
#zera{position:absolute;inset:0;z-index:4;background:#0b0d0c;overflow:hidden;border-radius:6px;user-select:none;-webkit-user-select:none}
#zera.hide{display:none}
#zera canvas{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none}
#zera .zt-top{position:absolute;top:0;left:0;right:0;display:flex;align-items:center;gap:12px;padding:10px 12px;z-index:3;background:linear-gradient(#0b0d0cdd,transparent);pointer-events:none}
#zera .zt-top button{pointer-events:auto}
#zera .zt-logo{font:900 22px/1 Archivo,sans-serif;letter-spacing:.01em}
#zera .zt-info{display:flex;align-items:center;gap:8px;font:12px "JetBrains Mono",monospace;color:#bdbdbd;min-width:0}
#zera .zt-it{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#zera .zt-dot{width:12px;height:12px;border-radius:50%;flex:none;box-shadow:0 0 12px currentColor}
#zera .zt-sp{flex:1}
#zera .zt-labels{position:absolute;inset:0;pointer-events:none;z-index:2}
#zera .zt-seat{position:absolute;transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;gap:5px}
#zera .zt-seat .nm,#zera .zt-seat-me{padding:6px 10px;border-radius:6px;background:#161616e6;border:1px solid #2a2a2a;font-weight:600;font-size:13px;white-space:nowrap;display:flex;gap:8px;align-items:center;transition:box-shadow .2s,border-color .2s}
#zera .cnt{font:12px "JetBrains Mono",monospace;color:#a8a8a8}
#zera .turn .nm,#zera .zt-seat-me.turn{border-color:#fff;box-shadow:0 0 0 2px #ffffff30,0 0 26px #ffffff40}
#zera .badge{font:900 11px Archivo,sans-serif;letter-spacing:.06em;padding:3px 8px;border-radius:4px;background:#F5B700;color:#161616;animation:zpop .4s}
#zera .zt-catch{pointer-events:auto;height:34px;animation:zpulse .7s infinite}
#zera .zt-me{position:absolute;left:12px;bottom:14px;z-index:3}
#zera .zt-banner{position:absolute;left:50%;top:36%;transform:translate(-50%,-50%);font:900 clamp(26px,4.6vw,54px)/1.05 Archivo,sans-serif;text-align:center;text-shadow:0 4px 28px #000,0 0 2px #000;pointer-events:none;z-index:3;opacity:0;width:90%;text-wrap:balance}
#zera .zt-banner.go{animation:zban 1.9s ease-out}
@keyframes zban{0%{opacity:0;transform:translate(-50%,-50%) scale(.55)}12%{opacity:1;transform:translate(-50%,-50%) scale(1.08)}22%{transform:translate(-50%,-50%) scale(1)}80%{opacity:1}100%{opacity:0;transform:translate(-50%,-62%) scale(1)}}
#zera .zt-flash{position:absolute;inset:0;pointer-events:none;z-index:2;opacity:0;background:radial-gradient(ellipse at center,transparent 35%,#e5484dcc 130%)}
#zera .zt-flash.go{animation:zfl .8s ease-out}
@keyframes zfl{0%{opacity:1}100%{opacity:0}}
#zera .zt-stamp{position:absolute;font:900 26px Archivo,sans-serif;letter-spacing:.04em;padding:5px 14px;border:4px solid currentColor;border-radius:8px;background:#0b0d0ccc;z-index:3;pointer-events:none;white-space:nowrap;animation:zstamp 1.5s ease-out forwards}
@keyframes zstamp{0%{opacity:0;transform:translate(-50%,-50%) rotate(-12deg) scale(2.8)}14%{opacity:1;transform:translate(-50%,-50%) rotate(-12deg) scale(.94)}24%{transform:translate(-50%,-50%) rotate(-12deg) scale(1)}80%{opacity:1}100%{opacity:0;transform:translate(-50%,-50%) rotate(-12deg) scale(1)}}
#zera .zt-bar{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);display:flex;gap:10px;align-items:center;z-index:3;max-width:calc(100% - 24px);flex-wrap:wrap;justify-content:center}
#zera .zt-bar .st{font-size:14px;color:#e6e6e6;padding:9px 12px;background:#161616e0;border-radius:6px;border:1px solid #2a2a2a}
#zera .zt-btn{height:42px;padding:0 16px;border-radius:6px;border:1px solid #2f2f2f;background:#262626;color:#eee;font:800 14px Archivo,sans-serif;letter-spacing:.03em;cursor:pointer}
#zera .zt-btn:hover{background:#303030}
#zera .zt-btn:disabled{opacity:.45;cursor:default}
#zera .zt-btn.hot{background:#F2F2F2;color:#161616;border-color:#fff}
#zera .zt-btn.bad{background:#E5484D;color:#fff;border-color:#E5484D}
#zera .zt-btn.last{background:#F5B700;color:#161616;border:0;font-size:17px;padding:0 22px;animation:zpulse .9s infinite}
#zera .zt-mini{height:30px;padding:0 10px;border-radius:4px;border:1px solid #333;background:none;color:#aaa;font-size:12px;cursor:pointer}
@keyframes zpulse{50%{transform:scale(1.07)}}
@keyframes zpop{0%{transform:scale(0)}70%{transform:scale(1.25)}100%{transform:scale(1)}}
#zera .zt-colors{position:absolute;inset:0;display:grid;place-items:center;background:#000b;z-index:6}
#zera .zt-colors.hide,#zera .zt-panel.hide{display:none}
#zera .zt-colors .box{background:#161616;border:1px solid #2a2a2a;border-radius:10px;padding:22px;text-align:center;font:800 18px Archivo,sans-serif}
#zera .zt-colors .row{display:flex;gap:14px;margin-top:16px;flex-wrap:wrap;justify-content:center}
#zera .zt-colors button{width:86px;height:86px;border-radius:50%;border:3px solid #ffffff40;font:800 14px Archivo,sans-serif;color:#fff;text-shadow:0 1px 4px #000;cursor:pointer;transition:transform .15s}
#zera .zt-colors button:hover{transform:scale(1.1)}
#zera .zt-panel{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:5;background:#141414f2;border:1px solid #2a2a2a;border-radius:10px;padding:24px;width:min(400px,92%);text-align:center;box-shadow:0 30px 80px #000c;max-height:92%;overflow:auto}
#zera .zt-panel h2{font:900 38px/1 Archivo,sans-serif;margin:0 0 8px}
#zera .zt-panel h2 b,#zera .zt-logo b{color:#F5B700}
#zera .zt-panel p{color:#9a9a9a;margin:0 0 16px;font-size:14px}
#zera .zt-panel ul{list-style:none;padding:0;margin:0 0 16px;text-align:left}
#zera .zt-panel li{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 10px;border-radius:6px;background:#1e1e1e;margin-bottom:6px;font-weight:600}
#zera .zt-panel li small{color:#8a8a8a;font-weight:400;margin-left:6px}
#zera .zt-panel .row{display:flex;gap:8px;justify-content:center;flex-wrap:wrap}
#zera .zt-num{font:12px "JetBrains Mono",monospace;color:#aaa}
#zera .zt-win h2{font-size:clamp(34px,6vw,60px);color:#F5B700;animation:zpop .6s}
@media(prefers-reduced-motion:reduce){#zera *{animation-duration:.01s!important}}
`;
  document.head.append(s);
}
