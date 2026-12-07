/* SINUCA no Bar Dois Irmãos: sinuca brasileira (regras CBBS) num boteco de bairro, em 3D.
   three.js 0.187 com WebGPURenderer (cai para WebGL 2 sozinho). O anfitrião confere cada tacada e manda o resultado. */
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.webgpu.js';
import { L as TL, W as TW, R, ZB, DR, SPOTS, NAMES, COLORS, POCKETS, simulate, powerToSpeed, FPS, evaluate, newMatch, daVez, allowed, shotType, inD, botPlan } from './sinuca-regras.js';

const BOTS = ['Seu Zé', 'Dona Cida', 'Tonhão', 'Juninho', 'Baiano'];
const TY = 0.80, BY = TY + R, CB = 0.10;   /* altura do pano, centro das bolas, margem do pano sob as tabelas */
const HEX = id => COLORS[id];

export function init(tq){
  let L = null, S = null, open = false, V = null, notified = false, lastBreaker = null, botTimer = 0;
  const isHost = () => !!L && L.host === tq.id;
  const toHost = m => { m.t = 'sn'; if (isHost()) hostMsg(tq.id, m); else if (L) tq.send(L.host, m); };

  /* ================= mensagens ================= */
  function onMsg(from, d){
    if (d.k === 'lobby'){
      if (!d.L || d.L.host !== from) return;
      if (L && L.host !== from && (L.running || from > L.host)) return;
      L = d.L;
      if (!L.running){ S = null; V?.sync(); }
      if (!open && !notified){ notified = true; tq.toast(`${L.hostName} abriu a mesa de sinuca do bar. Clique no botão de jogos.`, 6000); }
      tq.flagGame(open ? 'open' : 'ping'); V?.hud(); return;
    }
    if (d.k === 'close'){ if (L?.host === from) closed('A mesa de sinuca fechou.'); return; }
    if (d.k === 'st'){ if (L?.host === from) recv(d.S, d.shot); return; }
    if (d.k === 'aim'){ if (S && from === S.turn && from !== tq.id) V?.remoteAim(d); if (isHost()) tq.peers().forEach(p => p.id !== from && tq.send(p.id, d)); return; }
    if (d.k === 'hi'){ if (isHost()) onPeer(from); return; }
    if (isHost()) hostMsg(from, d);
  }
  function closed(msg){ L = null; S = null; notified = false; clearTimeout(botTimer); V?.sync(); V?.hud(); tq.flagGame(open ? 'open' : false); if (msg) tq.toast(msg); }
  function onPeer(id){ if (!isHost()) return; tq.send(id, { t: 'sn', k: 'lobby', L }); if (S) tq.send(id, { t: 'sn', k: 'st', S }); }
  function onLeave(id){
    if (L?.host === id) return closed('O anfitrião saiu: a mesa de sinuca fechou.');
    if (!isHost()) return;
    const seat = L.seats.find(s => s.id === id); if (!seat) return;
    if (!S){ L.seats = L.seats.filter(s => s.id !== id); return pushLobby(); }
    const p = S.players.find(p => p.id === id); if (!p || p.bot) return;
    p.bot = true; p.name += ' (bot)'; seat.bot = true; push(S, null);
  }

  /* ================= anfitrião ================= */
  function pushLobby(){ L.running = !!S; tq.broadcast({ t: 'sn', k: 'lobby', L }); tq.flagGame(open ? 'open' : 'ping'); V?.hud(); }
  function openTable(){ L = { host: tq.id, hostName: tq.name, seats: [{ id: tq.id, name: tq.name }], running: false }; pushLobby(); }
  function hostMsg(from, d){
    if (d.k === 'sit'){ if (L.running || L.seats.length >= 2 || L.seats.some(s => s.id === from)) return; L.seats.push({ id: from, name: from === tq.id ? tq.name : tq.nameOf(from) }); return pushLobby(); }
    if (d.k === 'stand'){ if (L.running) return; L.seats = L.seats.filter(s => s.id !== from); return pushLobby(); }
    if (!S || S.over) return;
    if (d.k === 'shot') return hostShot(from, d.shot);
    if (d.k === 'pass'){
      if (S.turn !== from || S.recusa?.by !== from) return;
      const N = clone(S), o = N.players.find(p => p.id !== from);
      N.seq++; N.turn = o.id; N.recusa = null; N.last = { kind: 'passou', text: `${nameIn(N, from)} passou a jogada. Vez de ${o.name}` };
      return push(N, null);
    }
    if (d.k === 'concede'){
      if (!S.players.some(p => p.id === from)) return;
      const N = clone(S), o = N.players.find(p => p.id !== from);
      N.seq++; N.over = true; N.winner = o.id; o.wins++; N.last = { kind: 'fim', text: `${nameIn(N, from)} desistiu. ${o.name} venceu`, who: o.id };
      return push(N, null);
    }
  }
  const clone = o => JSON.parse(JSON.stringify(o));
  const nameIn = (X, id) => X.players.find(p => p.id === id)?.name || '?';
  function hostShot(from, sh){
    if (S.turn !== from || !sh || !Array.isArray(sh.a)) return;
    const v = sh.v | 0; if (!allowed(S, v)) return;
    let [ax, az] = sh.a.map(Number); const n = Math.sqrt(ax * ax + az * az); if (!(n > 0)) return; ax /= n; az /= n;
    const shot = { a: [ax, az], p: Math.min(1, Math.max(0, +sh.p || 0)), sp: [Math.max(-1, Math.min(1, +sh.sp?.[0] || 0)), Math.max(-1, Math.min(1, +sh.sp?.[1] || 0))], v, cue: null };
    shot.s = powerToSpeed(shot.p);
    if (S.inHand){ const c = sh.cue; if (!c || !inD(+c[0], +c[1], S.balls)) return; shot.cue = [+c[0], +c[1]]; }
    const res = simulate(S.balls, shot);
    push(evaluate(S, shot, res), shot, res.frames.length / FPS);
  }
  function push(N, shot, dur = 0){
    tq.broadcast({ t: 'sn', k: 'st', S: N, shot });
    recv(N, shot);
    if (N.over){ L.running = true; }
    clearTimeout(botTimer);
    const cur = N.players.find(p => p.id === N.turn);
    if (!N.over && cur?.bot) botTimer = setTimeout(botMove, dur * 1000 + 1500);
  }
  function botMove(){
    if (!isHost() || !S || S.over) return;
    const cur = S.players.find(p => p.id === S.turn); if (!cur?.bot) return;
    const plan = botPlan(S);
    /* mostra o bot mirando antes de tacar */
    let i = 0; const start = Math.atan2(plan.a[1], plan.a[0]) + 0.5;
    const t = setInterval(() => {
      i++; const k = Math.min(1, i / 14), ang = start + (Math.atan2(plan.a[1], plan.a[0]) - start) * (1 - (1 - k) ** 3);
      const m = { t: 'sn', k: 'aim', a: [Math.cos(ang), Math.sin(ang)], p: k > .8 ? plan.p * (k - .8) * 5 : 0, cue: plan.cue };
      tq.broadcast(m); V?.remoteAim(m);
      if (i >= 18){ clearInterval(t); hostShot(cur.id, plan); }
    }, 70);
  }
  const host = {
    addBot(){ if (L.running || L.seats.length >= 2) return; L.seats.push({ id: 'bot-' + Math.random().toString(36).slice(2, 8), name: BOTS[Math.floor(Math.random() * BOTS.length)], bot: true }); pushLobby(); },
    kick(id){ if (L.running || id === tq.id) return; L.seats = L.seats.filter(s => s.id !== id); pushLobby(); },
    start(){
      if (L.seats.length < 2) return;
      const ps = L.seats.map(s => ({ ...s, wins: S?.players.find(p => p.id === s.id)?.wins || 0 }));
      /* primeira saída por sorteio, depois alterna (art. 2º) */
      const breaker = lastBreaker && ps.some(p => p.id === lastBreaker) ? ps.find(p => p.id !== lastBreaker).id : ps[crypto.getRandomValues(new Uint8Array(1))[0] % 2].id;
      lastBreaker = breaker;
      const N = newMatch(ps, breaker); N.seq = (S?.seq || 0) + 1;
      N.last = { kind: 'inicio', text: `Sorteio: ${ps.find(p => p.id === breaker).name} dá a saída` };
      L.running = true; S = null; pushLobby(); push(N, null);
    },
    lobby(){ clearTimeout(botTimer); S = null; L.running = false; L.seats = L.seats.filter(s => s.bot || s.id === tq.id || tq.peers().some(p => p.id === s.id)); tq.broadcast({ t: 'sn', k: 'st', S: null }); pushLobby(); V?.sync(); },
    close(){ clearTimeout(botTimer); tq.broadcast({ t: 'sn', k: 'close' }); closed(); }
  };

  function recv(N, shot){
    const prev = S;
    S = N;
    if (!V) return;
    if (shot && prev && N && N.seq === prev.seq + 1) V.play(prev, shot, N);
    else V.sync();
  }

  async function toggle(force){
    open = force ?? !open;
    if (open){
      if (!V){ try { V = await makeView(); } catch (e){ console.error(e); open = false; tq.toast('Não deu para abrir a sinuca 3D neste navegador.'); return; } }
      V.show();
      if (L && !isHost()) tq.send(L.host, { t: 'sn', k: 'hi' }); else if (!L) tq.broadcast({ t: 'sn', k: 'hi' });
    } else V?.hide();
    tq.flagGame(open ? 'open' : (L ? 'ping' : false));
  }

  /* ================================================================
     CENA 3D: o boteco
     ================================================================ */
  async function makeView(){
    injectCss();
    const root = document.createElement('div'); root.id = 'sinuca';
    root.innerHTML = `<div class="sn-top"><div class="sn-logo">SINUCA<small>BAR DOIS IRMÃOS</small></div><div class="sn-score"></div><div class="sn-sp"></div>
      <button type="button" class="ghost sn-cam" title="Trocar câmera (C)">Câmera</button><button type="button" class="ghost sn-amb" title="Barulho do bar">Ambiente</button><button type="button" class="ghost sn-full">Tela cheia</button><button type="button" class="ghost sn-x">Fechar</button></div>
      <div class="sn-flash"></div><div class="sn-banner"></div><div class="sn-stamps"></div>
      <div class="sn-power hide"><div class="sn-pfill"></div><span>FORÇA</span></div>
      <div class="sn-spin hide" title="Efeito: clique onde a ponta do taco bate na branca"><i></i></div>
      <div class="sn-bottom"><div class="sn-phase"></div><div class="sn-balls"></div><div class="sn-acts"></div><div class="sn-msg"></div></div>
      <div class="sn-help"></div><div class="sn-panel hide"></div>`;
    tq.stage.append(root);
    const q = s => root.querySelector(s);
    q('.sn-x').onclick = () => toggle(false);
    q('.sn-full').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen()).catch(() => {});
    await document.fonts.load('900 100px Archivo').catch(() => {});

    const renderer = new THREE.WebGPURenderer({ antialias: true });
    await renderer.init();
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    root.prepend(renderer.domElement);
    const scene = new THREE.Scene(); scene.background = new THREE.Color('#050505');
    const camera = new THREE.PerspectiveCamera(48, 1, 0.03, 40);

    const bar = buildBar(scene);
    const tbl = buildTable(scene);

    /* bolas: cor lisa, sem número, como na sinuca brasileira; gastas, com riscos e marca de giz na branca */
    const balls = [];
    const ballGeo = new THREE.SphereGeometry(R, 40, 28);
    for (let id = 0; id < 8; id++){
      const tex = canvasTex(256, 128, g => {
        g.fillStyle = HEX(id); g.fillRect(0, 0, 256, 128);
        for (let i = 0; i < 26; i++){ g.strokeStyle = id === 7 ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.22)'; g.lineWidth = .7; g.beginPath(); const x = Math.random() * 256, y = 20 + Math.random() * 88; g.moveTo(x, y); g.lineTo(x + (Math.random() - .5) * 18, y + (Math.random() - .5) * 6); g.stroke(); }
        for (let i = 0; i < 5; i++){ g.fillStyle = id === 0 ? 'rgba(120,110,90,.35)' : 'rgba(0,0,0,.25)'; g.beginPath(); g.arc(Math.random() * 256, 16 + Math.random() * 96, 1 + Math.random() * 2.2, 0, 7); g.fill(); }
        if (id === 0) for (let i = 0; i < 4; i++){ g.fillStyle = 'rgba(40,90,190,.5)'; g.beginPath(); g.arc(Math.random() * 256, 30 + Math.random() * 70, 2 + Math.random() * 3, 0, 7); g.fill(); }
      });
      const m = new THREE.Mesh(ballGeo, new THREE.MeshPhysicalMaterial({ map: tex, roughness: id === 0 ? .28 : .2, clearcoat: .5, clearcoatRoughness: .25 }));
      m.castShadow = true; m.rotation.set(Math.random() * 6, Math.random() * 6, 0);
      m.userData = { id, fall: 0 }; scene.add(m); balls.push(m);
    }

    /* taco de bar: madeira clara, cabo escuro, ponta azul de giz */
    const cue = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(.0062, .0145, 1.45, 18), new THREE.MeshStandardMaterial({ map: canvasTex(64, 512, g => {
      const gr = g.createLinearGradient(0, 0, 0, 512); gr.addColorStop(0, '#3a1d10'); gr.addColorStop(.36, '#3a1d10'); gr.addColorStop(.37, '#d8b47c'); gr.addColorStop(1, '#e8cc98');
      g.fillStyle = gr; g.fillRect(0, 0, 64, 512); g.fillStyle = '#c9a26b'; g.fillRect(0, 184, 64, 6); g.fillStyle = '#e9e2d2'; g.fillRect(0, 504, 64, 4); g.fillStyle = '#2c5fb8'; g.fillRect(0, 508, 64, 4);
      for (let i = 0; i < 60; i++){ g.fillStyle = 'rgba(0,0,0,.12)'; g.fillRect(Math.random() * 64, Math.random() * 512, 1, 6 + Math.random() * 20); }
    }), roughness: .5 }));
    shaft.rotation.x = Math.PI / 2; shaft.position.z = -0.725 - R * 1.1; shaft.castShadow = true;
    cue.add(shaft); cue.visible = false; scene.add(cue);

    /* guia de mira */
    const guideMat = new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: .55 });
    const mkLine = () => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(6), 3)); const l = new THREE.Line(g, guideMat); l.frustumCulled = false; scene.add(l); return l; };
    const gl1 = mkLine(), gl2 = mkLine(), gl3 = mkLine();
    const ghost = new THREE.Mesh(new THREE.RingGeometry(R * .9, R, 32), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: .6, side: THREE.DoubleSide }));
    ghost.rotation.x = -Math.PI / 2; scene.add(ghost);
    const setL = (l, a, b) => { const p = l.geometry.attributes.position; p.setXYZ(0, a[0], BY, a[1]); p.setXYZ(1, b[0], BY, b[1]); p.needsUpdate = true; l.visible = true; };

    /* ---------- estado local de mira ---------- */
    const A = { ang: -Math.PI / 2, p: 0, spin: [0, 0], cue: null, vis: null, manual: null, charging: false, drag: null };
    let autoSeq = -1, mode = 'bar', anim = null, ambient = null, lastAimSent = 0, remote = null, lastTurnKey = '';
    const camPos = new THREE.Vector3(2.6, 2.0, 3.0), camLook = new THREE.Vector3(0, TY, 0), tPos = new THREE.Vector3(), tLook = new THREE.Vector3();
    let mira = 0.95;
    const aimVec = () => [Math.cos(A.ang), Math.sin(A.ang)];
    const myTurn = () => S && !S.over && S.turn === tq.id && !anim;
    const ballsNow = () => S ? S.balls : [];
    function cuePos(){
      if (!S) return null;
      if (S.inHand){ if (S.turn === tq.id && A.cue) return A.cue; if (remote?.cue) return remote.cue; return [0, ZB + DR * .5]; }
      const w = S.balls.find(b => b.id === 0); return w?.on ? [w.x, w.z] : null;
    }

    /* primeiro contato da linha de mira */
    function trace(c, a){
      let best = null;
      for (const b of ballsNow()){
        if (!b.on || b.id === 0) continue;
        const fx = c[0] - b.x, fz = c[1] - b.z, bb = fx * a[0] + fz * a[1], cc = fx * fx + fz * fz - 4 * R * R, disc = bb * bb - cc;
        if (disc < 0) continue; const t = -bb - Math.sqrt(disc); if (t < 0) continue;
        if (!best || t < best.t) best = { t, ball: b };
      }
      let tw = Infinity;
      if (a[0]) tw = Math.min(tw, ((a[0] > 0 ? TW / 2 - R : -TW / 2 + R) - c[0]) / a[0]);
      if (a[1]) tw = Math.min(tw, ((a[1] > 0 ? TL / 2 - R : -TL / 2 + R) - c[1]) / a[1]);
      if (best && best.t < tw) return best;
      return { t: tw, ball: null };
    }

    /* ---------- câmera ---------- */
    function camTarget(dt){
      const c = cuePos();
      const w = root.clientWidth, h = root.clientHeight, asp = w / Math.max(h, 1);
      if (mode === 'mira' && c && !anim){
        const a = aimVec();
        tPos.set(c[0] - a[0] * mira, BY + .18 + mira * .32, c[1] - a[1] * mira); tLook.set(c[0] + a[0] * .55, TY, c[1] + a[1] * .55);
      } else if (mode === 'cima' || (mode === 'mira' && anim)){
        const fov = camera.fov * Math.PI / 360, need = Math.max((TL + .5) / 2 / Math.tan(fov) / Math.max(asp, .1), (TW + .5) / 2 / Math.tan(fov));
        const land = asp > 1.05, hh = land ? Math.max((TW + .45) / 2 / Math.tan(fov), (TL + .45) / 2 / Math.tan(fov) / asp) : need;
        tPos.set(0, TY + hh, 0.0001); tLook.set(0, TY, 0);
        camera.up.set(land ? 1 : 0, land ? 0 : 0, land ? 0 : -1);
        return;
      } else {
        const t = performance.now() / 1000;
        tPos.set(2.3 + Math.sin(t * .07) * .35, 1.85, 2.75 + Math.cos(t * .07) * .2); tLook.set(-.2, TY - .05, -.2);
      }
      camera.up.set(0, 1, 0);
    }
    q('.sn-cam').onclick = () => { mode = mode === 'mira' ? 'cima' : mode === 'cima' ? 'bar' : 'mira'; tq.toast(mode === 'mira' ? 'Câmera atrás da branca' : mode === 'cima' ? 'Câmera de cima' : 'Câmera do bar'); };
    renderer.domElement.addEventListener('wheel', e => { if (mode === 'mira'){ e.preventDefault(); mira = Math.min(2.2, Math.max(.35, mira * (e.deltaY > 0 ? 1.1 : .9))); } }, { passive: false });

    /* ---------- entrada ---------- */
    const ray = new THREE.Raycaster(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BY), hit = new THREE.Vector3(), ndc = new THREE.Vector2();
    function tablePoint(e){
      const r = renderer.domElement.getBoundingClientRect();
      ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
      ray.setFromCamera(ndc, camera); return ray.ray.intersectPlane(plane, hit) ? [hit.x, hit.z] : null;
    }
    function aimAt(p){ const c = cuePos(); if (!c || !p) return; const dx = p[0] - c[0], dz = p[1] - c[1]; if (dx * dx + dz * dz < 1e-5) return; A.ang = Math.atan2(dz, dx); sendAim(); }
    function placeCue(p){
      if (!p) return; let [x, z] = p;
      z = Math.max(ZB, z); const dx = x, dz = z - ZB, d = Math.sqrt(dx * dx + dz * dz), m = DR - .002;
      if (d > m){ x = dx / d * m; z = ZB + dz / d * m; }
      if (inD(x, z, S.balls)) A.cue = [x, z]; sendAim();
    }
    const cv = renderer.domElement;
    cv.addEventListener('pointerdown', e => {
      if (!myTurn() || e.button === 2) return;
      const p = tablePoint(e), c = cuePos();
      if (S.inHand && p && c && (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 < (R * 3.5) ** 2){ A.drag = 'cue'; } else { A.drag = 'aim'; aimAt(p); }
      cv.setPointerCapture(e.pointerId);
    });
    cv.addEventListener('pointermove', e => { if (!A.drag || !myTurn()) return; const p = tablePoint(e); if (A.drag === 'cue') placeCue(p); else aimAt(p); });
    cv.addEventListener('pointerup', () => { A.drag = null; });

    /* força: puxa a barra para baixo e solta */
    const pw = q('.sn-power'), pf = q('.sn-pfill');
    let pwDrag = null;
    pw.addEventListener('pointerdown', e => { if (!myTurn()) return; pwDrag = e.clientY; pw.setPointerCapture(e.pointerId); });
    pw.addEventListener('pointermove', e => { if (pwDrag == null) return; A.p = Math.max(0, Math.min(1, (e.clientY - pwDrag) / (pw.clientHeight * .9))); sendAim(); });
    pw.addEventListener('pointerup', () => { if (pwDrag == null) return; pwDrag = null; if (A.p > .015) shoot(); else { A.p = 0; tq.toast('Segure na barra e puxe para baixo: quanto mais puxar, mais forte.'); } });
    pw.addEventListener('pointercancel', () => { pwDrag = null; A.p = 0; sendAim(); });
    pw.addEventListener('lostpointercapture', () => { if (pwDrag != null){ pwDrag = null; if (A.p > .015) shoot(); else A.p = 0; } });
    const spinEl = q('.sn-spin');
    spinEl.addEventListener('pointerdown', e => {
      const r = spinEl.getBoundingClientRect(); let x = (e.clientX - r.left) / r.width * 2 - 1, y = -((e.clientY - r.top) / r.height * 2 - 1);
      const d = Math.hypot(x, y); if (d > .8){ x *= .8 / d; y *= .8 / d; }
      if (Math.hypot(x, y) < .12){ x = 0; y = 0; }
      A.spin = [x, y]; spinEl.querySelector('i').style.transform = `translate(${x * 50}%,${-y * 50}%)`;
    });
    const onKey = e => {
      if (!open || /INPUT|TEXTAREA/.test(document.activeElement?.tagName)) return;
      if (e.key === 'c' || e.key === 'C'){ q('.sn-cam').click(); return; }
      if (!myTurn()) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight'){ e.preventDefault(); A.ang += (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? .0015 : .012); sendAim(); }
      if (e.key === ' ' && !e.repeat){ e.preventDefault(); A.charging = true; A.p = 0; }
    };
    const onKeyUp = e => { if (e.key === ' ' && A.charging){ e.preventDefault(); A.charging = false; if (myTurn() && A.p > .015) shoot(); else A.p = 0; } };
    addEventListener('keydown', onKey); addEventListener('keyup', onKeyUp);

    function sendAim(){
      const now = performance.now(); if (now - lastAimSent < 80 || !L) return; lastAimSent = now;
      const m = { t: 'sn', k: 'aim', a: aimVec(), p: A.p, cue: S?.inHand ? A.cue : null };
      if (isHost()) tq.broadcast(m); else toHost(m);
    }
    function shoot(){
      const vis = targetBall();
      if (S.inHand && !(A.cue && inD(A.cue[0], A.cue[1], S.balls))){ tq.toast('Põe a branca dentro do D primeiro.'); A.p = 0; return; }
      toHost({ k: 'shot', shot: { a: aimVec(), p: A.p, sp: A.spin, v: vis, cue: S.inHand ? A.cue : null } });
      A.p = 0; A.manual = null; pf.style.height = '0';
    }
    /* bola visada: a escolhida no botão; senão a que está na linha da mira, se puder; senão a da vez.
       Mirar numa bola que não pode não trava a tacada: a regra julga depois (tocar outra antes é falta) */
    function targetBall(){
      if (A.manual != null && allowed(S, A.manual)) return A.manual;
      if (A.vis != null && allowed(S, A.vis)) return A.vis;
      return daVez(S.balls);
    }
    function remoteAim(m){ remote = { a: m.a, p: m.p || 0, cue: m.cue, at: performance.now() }; if (!myTurn()) A.ang = Math.atan2(m.a[1], m.a[0]); }

    /* ---------- reprodução da tacada ---------- */
    function play(prev, shot, N){
      const res = simulate(prev.balls, shot);
      if (anim){ clearTimeout(anim.timer); anim = null; }
      anim = { res, t: -0.16, start: performance.now() + 160, N, ev: 0, lastSnd: -1, shot, prev };
      /* aba em segundo plano quase não desenha: garante que a vez anda mesmo assim */
      anim.timer = setTimeout(() => { if (anim?.N === N) finish(); }, res.frames.length / FPS * 1000 + 1200);
      A.ang = Math.atan2(shot.a[1], shot.a[0]);
      sfx('taco', shot.p);
      remote = null;
      hud();
    }
    function finish(){
      const N = anim.N; clearTimeout(anim.timer); anim = null;
      for (const m of balls) m.userData.fall = 0;
      sync(); effects(N);
    }
    function effects(N){
      const k = N.last?.kind, txt = N.last?.text || '';
      if (k === 'ponto'){ stamp(`+${N.last.ball}`, HEX(N.last.ball)); sfx('ponto'); }
      if (k === 'falta'){ flash(); stamp(txt.includes('Suicidou') ? 'SUICIDOU!' : 'FALTA! +7', '#E5484D'); sfx('falta'); }
      if (k === 'saida'){ banner('Saída de novo'); }
      if (k === 'empate'){ banner('Empate! Vai na preta'); sfx('ponto'); }
      if (k === 'fim'){
        const w = N.players.find(p => p.id === N.winner), l = N.players.find(p => p.id !== N.winner);
        banner(`${w.name} ganhou!`); sfx('palmas'); setTimeout(() => hud(), 2400);
        stampAt(`${l.name.replace(' (bot)', '')} paga a ficha`, '#F5B700', 50, 56);
      }
      if (!N.over && N.turn && N.last?.kind !== 'fim'){
        const c = N.balls.find(b => b.id === 0), dv = daVez(N.balls);
        if (c?.on && dv && snookered(N.balls, c, N.balls.find(b => b.id === dv))) setTimeout(() => stamp('DEU SINUCA!', '#ffffff'), 500);
      }
    }
    function snookered(bs, c, t){
      const dx = t.x - c.x, dz = t.z - c.z, d = Math.hypot(dx, dz), nx = -dz / d, nz = dx / d;
      return [-1, 0, 1].every(s => {
        const tx = t.x + nx * R * .9 * s, tz = t.z + nz * R * .9 * s, lx = tx - c.x, lz = tz - c.z, l2 = lx * lx + lz * lz;
        return bs.some(b => b.on && b.id !== 0 && b.id !== t.id && (() => { const u = Math.max(0, Math.min(1, ((b.x - c.x) * lx + (b.z - c.z) * lz) / l2)), px = c.x + lx * u - b.x, pz = c.z + lz * u - b.z; return px * px + pz * pz < 4 * R * R; })());
      });
    }

    /* ---------- HUD ---------- */
    const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    function hud(){
      const panel = q('.sn-panel'), score = q('.sn-score'), acts = q('.sn-acts'), phase = q('.sn-phase'), chips = q('.sn-balls'), msg = q('.sn-msg');
      const playing = !!S;
      pw.classList.toggle('hide', !myTurn()); spinEl.classList.toggle('hide', !myTurn());
      score.innerHTML = playing ? S.players.map(p => `<div class="pl ${p.id === S.turn && !S.over ? 'turn' : ''}"><span class="nm">${esc(p.name)}</span><b>${p.score}</b><small>${p.wins} ${p.wins === 1 ? 'vitória' : 'vitórias'}</small></div>`).join('<i>x</i>') : '';
      if (!playing){
        chips.innerHTML = acts.innerHTML = phase.textContent = msg.textContent = ''; q('.sn-help').textContent = '';
        mode = 'bar'; panel.classList.remove('hide'); panel.innerHTML = lobbyHtml(); return;
      }
      if (S.over && !anim){ panel.classList.remove('hide'); panel.innerHTML = overHtml(); }
      else panel.classList.add('hide');
      const dv = daVez(S.balls), cur = S.players.find(p => p.id === S.turn), mine = S.turn === tq.id;
      const who = mine ? 'Você' : esc(cur?.name || '');
      let ph = '';
      if (S.over) ph = 'Fim de partida';
      else if (S.complementar && S.saida) ph = `${who}: partida complementar, só a preta`;
      else if (S.saida) ph = `${who} na saída: jogue a vermelha (1)`;
      else if (S.phase === 'vez') ph = `${who}: jogue a da vez, ${NAMES[dv]} (${dv})`;
      else if (S.phase === 'livre') ph = `${who}: colorida livre, qualquer bola`;
      else ph = `${who}: da vez (${NAMES[dv]}) ou colorida com castigo`;
      phase.innerHTML = `<i style="background:${HEX(dv)}"></i>${ph}`;
      const vis = myTurn() ? targetBall() : null, wrong = myTurn() && A.manual == null && A.vis != null && !allowed(S, A.vis);
      chips.innerHTML = myTurn() ? S.balls.filter(b => b.on && b.id > 0).map(b => {
        const ok = allowed(S, b.id), t = ok ? shotType(S, b.id) : '';
        return `<button type="button" data-v="${b.id}" class="${b.id === vis ? 'sel' : ''} ${ok ? '' : 'no'}" title="${NAMES[b.id]} (${b.id})${t ? ', ' + (t === 'castigo' ? 'com castigo' : t === 'livre' ? 'livre' : 'da vez') : ''}" style="--c:${HEX(b.id)}">${b.id}</button>`;
      }).join('') + (wrong ? `<span class="tp bad">a mira pega primeiro na ${NAMES[A.vis]}: vai ser falta</span>` : vis ? `<span class="tp">${shotType(S, vis) === 'castigo' ? 'com castigo: se errar, é falta' : shotType(S, vis) === 'livre' ? 'livre' : 'da vez'}</span>` : '') : '';
      let a = '';
      if (myTurn() && S.recusa?.by === tq.id){ const o = S.players.find(p => p.id !== tq.id); a += `<button type="button" class="sn-btn" data-a="pass">Passar a jogada pro ${esc(o.name)}</button>`; }
      if (!S.over && S.players.some(p => p.id === tq.id)) a += `<button type="button" class="sn-mini" data-a="concede">Desistir</button>`;
      acts.innerHTML = a;
      msg.textContent = S.last?.text || '';
      q('.sn-help').innerHTML = myTurn() ? (S.inHand ? 'Branca na mão: arraste a branca dentro do D. ' : '') + 'Arraste na mesa para mirar · ← → ajuste fino (Shift: mais fino) · puxe a barra FORÇA para baixo e solte, ou segure Espaço · C troca a câmera' : '';
    }
    function lobbyHtml(){
      if (!L) return `<h2>SINUCA</h2><p>Mesa de bar, regra brasileira: da vez, colorida livre, castigo e 7 de pena. Abra a mesa e chame alguém da call, ou jogue contra um freguês do bar.</p><div class="row"><button type="button" class="sn-btn hot" data-a="open">Abrir a mesa</button></div>`;
      const me = L.seats.some(s => s.id === tq.id), h = isHost();
      const seats = [0, 1].map(i => { const s = L.seats[i]; return s ? `<li><span>${esc(s.name)}${s.bot ? ' <small>freguês (bot)</small>' : ''}${s.id === L.host ? ' <small>anfitrião</small>' : ''}</span>${h && s.id !== tq.id ? `<button type="button" class="sn-mini" data-a="kick" data-id="${esc(s.id)}">Tirar</button>` : ''}</li>` : `<li class="vago"><span>Taco livre</span></li>`; }).join('');
      let b = '';
      if (!me && L.seats.length < 2) b += `<button type="button" class="sn-btn hot" data-a="sit">Pegar o taco</button>`;
      if (me && !h) b += `<button type="button" class="sn-btn" data-a="stand">Largar o taco</button>`;
      if (h && L.seats.length < 2) b += `<button type="button" class="sn-btn" data-a="bot">Chamar um freguês (bot)</button>`;
      if (h) b += `<button type="button" class="sn-btn hot" data-a="start" ${L.seats.length < 2 ? 'disabled' : ''}>Começar</button><button type="button" class="sn-mini" data-a="close">Fechar mesa</button>`;
      return `<h2>SINUCA</h2><p>${h ? 'Sua mesa. Dois jogadores, o resto assiste.' : `Mesa de ${esc(L.hostName)}.`} Quem perde paga a ficha.</p><ul>${seats}</ul><div class="row">${b}</div>`;
    }
    function overHtml(){
      const w = S.players.find(p => p.id === S.winner), h = isHost();
      return `<div class="sn-win"><h2>${esc(w?.name || '')}</h2><p>ganhou a partida · ${S.players.map(p => `${esc(p.name)} ${p.score}`).join(' x ')}</p>
        <div class="row">${h ? `<button type="button" class="sn-btn hot" data-a="again">Revanche</button><button type="button" class="sn-btn" data-a="lobby">Voltar pra mesa</button>` : `<span class="sn-wait">Esperando ${esc(L?.hostName || 'o anfitrião')}…</span>`}</div></div>`;
    }
    root.addEventListener('click', e => {
      const b = e.target.closest('button[data-a],button[data-v]'); if (!b) return;
      if (b.dataset.v){ const v = +b.dataset.v; if (allowed(S, v)){ A.manual = A.manual === v ? null : v; hud(); } else tq.toast(`Agora não dá: tem que visar a da vez (${daVez(S.balls)}).`); return; }
      const a = b.dataset.a;
      if (a === 'open') return openTable();
      if (a === 'sit') return toHost({ k: 'sit' });
      if (a === 'stand') return toHost({ k: 'stand' });
      if (a === 'pass') return toHost({ k: 'pass' });
      if (a === 'concede'){ if (confirm('Desistir da partida?')) toHost({ k: 'concede' }); return; }
      if (!isHost()) return;
      if (a === 'bot') host.addBot(); if (a === 'kick') host.kick(b.dataset.id); if (a === 'start' || a === 'again') host.start();
      if (a === 'lobby') host.lobby(); if (a === 'close') host.close();
    });

    /* ---------- efeitos ---------- */
    function banner(t){ const b = q('.sn-banner'); b.textContent = t; b.classList.remove('go'); void b.offsetWidth; b.classList.add('go'); }
    function flash(){ const f = q('.sn-flash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go'); }
    function stampAt(t, c, x, y){ const s = document.createElement('div'); s.className = 'sn-stamp'; s.textContent = t; s.style.color = c; s.style.left = x + '%'; s.style.top = y + '%'; q('.sn-stamps').append(s); setTimeout(() => s.remove(), 2600); }
    const stamp = (t, c) => stampAt(t, c, 50 + (Math.random() - .5) * 10, 38 + (Math.random() - .5) * 8);

    /* ---------- sons gerados na hora ---------- */
    function sfx(kind, v = 1){
      const ac = tq.audio(); if (!ac || tq.deaf) return;
      const t = ac.currentTime, out = ac.createGain(); out.gain.value = .55; out.connect(ac.destination);
      const tone = (f, at, dur, vol, type = 'sine', f2) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f, t + at); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + at + dur); g.gain.setValueAtTime(0, t + at); g.gain.linearRampToValueAtTime(vol, t + at + .004); g.gain.exponentialRampToValueAtTime(.0001, t + at + dur); o.connect(g); g.connect(out); o.start(t + at); o.stop(t + at + dur + .05); };
      const noise = (at, dur, vol, freq, q2 = 1) => { const b = ac.createBuffer(1, Math.max(1, ac.sampleRate * dur | 0), ac.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3; const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q2; g.gain.value = vol; s.buffer = b; s.connect(f); f.connect(g); g.connect(out); s.start(t + at); };
      const k = Math.min(1, v);
      if (kind === 'bola'){ tone(3100 + Math.random() * 600, 0, .05, .25 * k); noise(0, .03, .5 * k, 4200, 2); }
      if (kind === 'tabela'){ noise(0, .09, .5 * k, 260, .8); tone(110, 0, .1, .15 * k); }
      if (kind === 'cacapa'){ noise(0, .35, .45, 180, .7); tone(85, .02, .3, .2); for (let i = 0; i < 4; i++) noise(.12 + i * .07, .04, .2, 900); }
      if (kind === 'taco'){ tone(900, 0, .04, .2 * (.4 + v)); noise(0, .03, .6 * (.4 + v), 2200, 1.5); }
      if (kind === 'ponto'){ tone(660, 0, .1, .1, 'triangle'); tone(880, .08, .16, .1, 'triangle'); }
      if (kind === 'falta'){ tone(220, 0, .25, .12, 'sawtooth', 110); }
      if (kind === 'palmas') for (let i = 0; i < 70; i++) noise(Math.random() * 2.2, .03, .25 + Math.random() * .25, 1200 + Math.random() * 1500, 1.2);
    }
    /* barulho de bar: geladeira em 60 Hz, ventilador e rua ao fundo */
    q('.sn-amb').onclick = () => {
      const ac = tq.audio(); if (!ac) return;
      if (ambient){ ambient.g.gain.setTargetAtTime(0, ac.currentTime, .3); const a2 = ambient; setTimeout(() => a2.stop(), 1200); ambient = null; q('.sn-amb').classList.remove('on'); return; }
      const g = ac.createGain(); g.gain.value = 0; g.connect(ac.destination);
      const hum = ac.createOscillator(); hum.frequency.value = 120; const hg = ac.createGain(); hg.gain.value = .012; hum.connect(hg); hg.connect(g); hum.start();
      const b = ac.createBuffer(1, ac.sampleRate * 4, ac.sampleRate), d = b.getChannelData(0); let last = 0; for (let i = 0; i < d.length; i++){ last = (last + .02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
      const src = ac.createBufferSource(); src.buffer = b; src.loop = true; const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500; const ng = ac.createGain(); ng.gain.value = .5; src.connect(f); f.connect(ng); ng.connect(g); src.start();
      g.gain.setTargetAtTime(.5, ac.currentTime, .5);
      ambient = { g, stop(){ hum.stop(); src.stop(); g.disconnect(); } }; q('.sn-amb').classList.add('on');
    };

    /* ---------- laço ---------- */
    const ro = new ResizeObserver(() => { const w = root.clientWidth, h = root.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); });
    ro.observe(root);
    const clock = new THREE.Clock(), qtmp = new THREE.Quaternion(), ax3 = new THREE.Vector3();
    const prevPos = balls.map(() => null);
    function placeBall(m, x, z, y = BY){
      const id = m.userData.id, p = prevPos[id];
      if (p){ const dx = x - p[0], dz = z - p[1], d = Math.hypot(dx, dz); if (d > 1e-6 && d < .3){ ax3.set(dz / d, 0, -dx / d); qtmp.setFromAxisAngle(ax3, d / R); m.quaternion.premultiply(qtmp); } }
      prevPos[id] = [x, z]; m.position.set(x, y, z);
    }
    function frame(){
      const dt = Math.min(clock.getDelta(), .05), now = performance.now() / 1000;
      bar.tick(dt, now);
      if (A.charging){ A.p = Math.min(1, A.p + dt * .55); sendAim(); }
      if (myTurn()) pf.style.height = (A.p * 100) + '%';
      /* bolas */
      if (anim){
        anim.t = (performance.now() - anim.start) / 1000;
        const fr = anim.res.frames, t = Math.max(0, anim.t), i = Math.min(fr.length - 1, Math.floor(t * FPS)), j = Math.min(fr.length - 1, i + 1), u = Math.min(1, t * FPS - i);
        for (const m of balls){
          const id = m.userData.id, a = fr[i], b = fr[j];
          if (a[id * 3 + 2]){ m.visible = true; m.userData.fall = 0; placeBall(m, a[id * 3] + (b[id * 3] - a[id * 3]) * u, a[id * 3 + 1] + (b[id * 3 + 1] - a[id * 3 + 1]) * u); }
          else if (fr[0][id * 3 + 2] || (id === 0 && anim.shot.cue)){
            /* caindo na caçapa */
            const pk = nearestPocket(m.position.x, m.position.z); m.userData.fall += dt;
            const f = m.userData.fall; m.visible = f < .45;
            m.position.x += (pk[0] - m.position.x) * Math.min(1, dt * 10); m.position.z += (pk[1] - m.position.z) * Math.min(1, dt * 10); m.position.y = BY - f * f * 2.2;
          } else m.visible = false;
        }
        if (anim.shot.cue && anim.t < 0){ placeBall(balls[0], anim.shot.cue[0], anim.shot.cue[1]); balls[0].visible = true; }
        const evs = anim.res.events;
        while (anim.ev < evs.length && evs[anim.ev][0] <= t){ const [et, k, v] = evs[anim.ev++]; if (t - et < .25 && (et - anim.lastSnd > .012 || k === 'cacapa')){ sfx(k, k === 'bola' ? v / 2.5 : v / 3); anim.lastSnd = et; } }
        if (t * FPS >= fr.length + FPS / 2) finish();
      } else {
        for (const m of balls){
          const b = S?.balls.find(x => x.id === m.userData.id);
          if (m.userData.id === 0 && S && S.inHand){ const c = cuePos(); m.visible = true; placeBall(m, c[0], c[1]); continue; }
          if (!S){ const sp = m.userData.id ? SPOTS[m.userData.id] : [0, ZB + DR * .5]; m.visible = true; placeBall(m, sp[0], sp[1]); continue; }
          m.visible = !!b?.on; if (b?.on) placeBall(m, b.x, b.z);
        }
      }
      /* taco e guia */
      const c = cuePos(), mine = myTurn(), watching = S && !S.over && !anim && !mine && remote && now * 1000 - remote.at < 4000;
      if (c && S && !S.over && (mine || watching || anim)){
        const a = anim ? anim.shot.a : mine ? aimVec() : remote.a;
        let pull = anim ? Math.max(0, -anim.t / .16) * (.04 + anim.shot.p * .22) : (mine ? A.p : remote.p) * .26;
        if (anim && anim.t > 0.25) cue.visible = false; else {
          cue.visible = true;
          const cp = anim ? anim.shot.cue || [anim.prev.balls[0].x, anim.prev.balls[0].z] : c;
          cue.position.set(cp[0] - a[0] * pull, BY + .012, cp[1] - a[1] * pull);
          cue.lookAt(cp[0] + a[0], BY + .012 - .09, cp[1] + a[1]);
        }
      } else cue.visible = false;
      if (mine && c){
        const a = aimVec(), tr = trace(c, a), g = [c[0] + a[0] * tr.t, c[1] + a[1] * tr.t];
        setL(gl1, c, g); ghost.visible = true; ghost.position.set(g[0], TY + .002, g[1]);
        if (tr.ball){
          A.vis = tr.ball.id;
          let nx = tr.ball.x - g[0], nz = tr.ball.z - g[1]; const nl = Math.hypot(nx, nz); nx /= nl; nz /= nl;
          setL(gl2, [tr.ball.x, tr.ball.z], [tr.ball.x + nx * .32, tr.ball.z + nz * .32]);
          const dot = a[0] * nx + a[1] * nz, tx = a[0] - dot * nx, tz = a[1] - dot * nz;
          setL(gl3, g, [g[0] + tx * .16, g[1] + tz * .16]);
          guideMat.color.set(allowed(S, A.manual ?? tr.ball.id) ? '#ffffff' : '#ff6a5e');
        } else { A.vis = null; gl2.visible = gl3.visible = false; guideMat.color.set('#ffffff'); }
      } else { gl1.visible = gl2.visible = gl3.visible = ghost.visible = false; }
      /* atualiza HUD quando a vez muda ou a bola visada muda */
      const key = `${S?.seq}|${anim ? 1 : 0}|${A.manual ?? A.vis}|${S?.inHand}`;
      if (key !== lastTurnKey){ lastTurnKey = key; hud(); if (myTurn() && S.seq !== autoSeq){ autoSeq = S.seq; if (mode === 'bar') mode = 'mira'; } }
      /* câmera */
      camTarget(dt);
      const k = 1 - Math.exp(-dt * (anim ? 2.5 : 5));
      camPos.lerp(tPos, k); camLook.lerp(tLook, k);
      camera.position.copy(camPos); camera.lookAt(camLook);
      renderer.render(scene, camera);
    }
    const nearestPocket = (x, z) => POCKETS.reduce((b, p) => ((p[0] - x) ** 2 + (p[1] - z) ** 2 < (b[0] - x) ** 2 + (b[1] - z) ** 2 ? p : b));

    function sync(){
      for (let i = 0; i < 8; i++) prevPos[i] = null;
      if (S?.inHand && S.turn === tq.id && !(A.cue && inD(A.cue[0], A.cue[1], S.balls))) A.cue = [0, ZB + DR * .5];
      if (S && !S.inHand) A.cue = null;
      if (S && S.turn === tq.id && !S.over){
        /* aponta a mira para a da vez no começo da vez */
        const c = cuePos(), t = S.balls.find(b => b.id === daVez(S.balls));
        if (c && t) A.ang = Math.atan2(t.z - c[1], t.x - c[0]);
        A.p = 0; A.manual = null;
      }
      hud();
    }
    window.sinucaTeste = { estado: () => S, tacar: (ang, p, v, cuePt) => { A.ang = ang; A.p = p; if (cuePt) A.cue = cuePt; A.manual = v ?? null; shoot(); }, anim: () => !!anim, plano: () => S && botPlan(S) };
    return {
      show(){ root.classList.remove('hide'); renderer.setAnimationLoop(frame); sync(); },
      hide(){ root.classList.add('hide'); renderer.setAnimationLoop(null); if (ambient) q('.sn-amb').click(); },
      sync, hud, play, remoteAim
    };
  }

  return { onMsg, onLeave, onPeer, toggle, get open(){ return open; } };
}

/* ================================================================
   O BAR: paredes de azulejo com faltas, tinta descascando, tijolo à mostra,
   piso de caquinho, forro de PVC amarelado, balcão, estufa, geladeira,
   mesa e cadeiras de plástico, engradados, TV de tubo, ventilador de parede, placas à mão.
   ================================================================ */
function buildBar(scene){
  const RX = 3, RZ = 3.6, RH = 2.85;
  const std = (o) => new THREE.MeshStandardMaterial(o);
  const add = (geo, mat, x, y, z, o = {}) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); if (o.ry) m.rotation.y = o.ry; if (o.rx) m.rotation.x = o.rx; if (o.rz) m.rotation.z = o.rz; if (o.shadow) m.castShadow = true; m.receiveShadow = true; scene.add(m); return m; };
  const box = (w, h, d, mat, x, y, z, o) => add(new THREE.BoxGeometry(w, h, d), mat, x, y, z, o);

  scene.add(new THREE.HemisphereLight('#c9c2b0', '#3a2a20', .32));

  /* piso de caquinho vermelho, com rejunte de cimento e gasto no caminho */
  const floorT = canvasTex(1024, 1024, g => {
    g.fillStyle = '#8f8a80'; g.fillRect(0, 0, 1024, 1024);
    const N = 22, cs = 1024 / N, P = [];
    for (let i = 0; i <= N; i++){ P[i] = []; for (let j = 0; j <= N; j++){ const e = i === 0 || j === 0 || i === N || j === N; P[i][j] = [i * cs + (e ? 0 : (Math.random() - .5) * cs * .7), j * cs + (e ? 0 : (Math.random() - .5) * cs * .7)]; } }
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++){
      const r = Math.random(); g.fillStyle = r < .04 ? '#d9cfb5' : r < .07 ? '#2b2724' : r < .1 ? '#c9a23a' : `hsl(${8 + Math.random() * 8},${45 + Math.random() * 15}%,${28 + Math.random() * 10}%)`;
      g.beginPath(); const pts = [P[i][j], P[i + 1][j], P[i + 1][j + 1], P[i][j + 1]].map(p => [p[0] + (Math.random() - .5) * 2, p[1] + (Math.random() - .5) * 2]);
      const cx = pts.reduce((s, p) => s + p[0], 0) / 4, cy = pts.reduce((s, p) => s + p[1], 0) / 4;
      pts.forEach((p, k) => { const x = cx + (p[0] - cx) * .9, y = cy + (p[1] - cy) * .9; k ? g.lineTo(x, y) : g.moveTo(x, y); }); g.fill();
    }
    for (let i = 0; i < 20000; i++){ g.fillStyle = `rgba(${Math.random() < .5 ? '0,0,0' : '255,240,220'},${Math.random() * .06})`; g.fillRect(Math.random() * 1024, Math.random() * 1024, 2, 2); }
    for (let i = 0; i < 6; i++){ const x = Math.random() * 1024, y = Math.random() * 1024, gr = g.createRadialGradient(x, y, 0, x, y, 60 + Math.random() * 80); gr.addColorStop(0, 'rgba(30,20,10,.25)'); gr.addColorStop(1, 'rgba(30,20,10,0)'); g.fillStyle = gr; g.fillRect(0, 0, 1024, 1024); }
    g.strokeStyle = 'rgba(20,15,10,.5)'; g.lineWidth = 1.2; for (let i = 0; i < 5; i++){ let x = Math.random() * 1024, y = Math.random() * 1024; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 8; k++){ x += (Math.random() - .5) * 60; y += Math.random() * 40; g.lineTo(x, y); } g.stroke(); }
  });
  floorT.wrapS = floorT.wrapT = THREE.RepeatWrapping; floorT.repeat.set(3, 3.6);
  add(new THREE.PlaneGeometry(RX * 2, RZ * 2), std({ map: floorT, roughness: .75 }), 0, 0, 0, { rx: -Math.PI / 2 });

  /* paredes */
  const wallMat = (w, opts = {}) => std({ map: wallTex(w, RH, opts), roughness: .92 });
  add(new THREE.PlaneGeometry(RX * 2, RH), wallMat(RX * 2, { brick: true, stain: .3 }), 0, RH / 2, -RZ);
  add(new THREE.PlaneGeometry(RZ * 2, RH), wallMat(RZ * 2, { missing: 9, stain: .8 }), -RX, RH / 2, 0, { ry: Math.PI / 2 });
  add(new THREE.PlaneGeometry(RZ * 2, RH), wallMat(RZ * 2, { brick: true, missing: 5 }), RX, RH / 2, 0, { ry: -Math.PI / 2 });
  /* frente: porta de aço de enrolar meio aberta para a rua à noite */
  const fw = wallTex(RX * 2, RH, { missing: 3 });
  const front = std({ map: fw, roughness: .92 });
  box(1.1, RH, .12, front, -RX + .55, RH / 2, RZ); box(1.1, RH, .12, front, RX - .55, RH / 2, RZ); box(3.8, .55, .12, front, 0, RH - .275, RZ);
  const slat = canvasTex(256, 512, g => {
    g.fillStyle = '#7d8084'; g.fillRect(0, 0, 256, 512);
    for (let y = 0; y < 512; y += 16){ const gr = g.createLinearGradient(0, y, 0, y + 16); gr.addColorStop(0, '#9a9da1'); gr.addColorStop(.5, '#6c6f73'); gr.addColorStop(1, '#4b4d50'); g.fillStyle = gr; g.fillRect(0, y, 256, 16); }
    for (let i = 0; i < 40; i++){ const x = Math.random() * 256, y = 300 + Math.random() * 212, r = 4 + Math.random() * 22, gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(120,55,20,.75)'); gr.addColorStop(1, 'rgba(120,55,20,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); }
  });
  box(3.8, .8, .03, std({ map: slat, roughness: .6, metalness: .5 }), 0, RH - .55 - .4, RZ - .03);
  add(new THREE.CylinderGeometry(.16, .16, 3.8, 20), std({ color: '#6e7175', roughness: .5, metalness: .6 }), 0, RH - .45, RZ - .14, { rz: Math.PI / 2 });
  /* rua: calçada e poste com luz de sódio */
  add(new THREE.PlaneGeometry(8, 4), std({ color: '#2a2826', roughness: 1 }), 0, -.02, RZ + 2, { rx: -Math.PI / 2 });
  const street = new THREE.PointLight('#ff9a3c', 3, 7, 1.4); street.position.set(1.4, 3, RZ + 2.2); scene.add(street);
  add(new THREE.PlaneGeometry(10, 6), new THREE.MeshBasicMaterial({ color: '#0d0b0b' }), 0, 2, RZ + 4);

  /* forro de PVC amarelado com mancha de goteira */
  const ceil = canvasTex(512, 512, g => {
    for (let x = 0; x < 512; x += 32){ g.fillStyle = `hsl(48,${20 + Math.random() * 10}%,${80 + Math.random() * 6}%)`; g.fillRect(x, 0, 32, 512); g.fillStyle = 'rgba(0,0,0,.12)'; g.fillRect(x, 0, 2, 512); }
    const gr = g.createRadialGradient(360, 150, 10, 360, 150, 110); gr.addColorStop(0, 'rgba(120,85,30,.45)'); gr.addColorStop(.8, 'rgba(120,85,30,.25)'); gr.addColorStop(1, 'rgba(120,85,30,0)'); g.fillStyle = gr; g.fillRect(0, 0, 512, 512);
  });
  add(new THREE.PlaneGeometry(RX * 2, RZ * 2), std({ map: ceil, roughness: .7 }), 0, RH, 0, { rx: Math.PI / 2 });

  /* luminária da mesa: chapa verde esmaltada descascada, duas lâmpadas, pendurada por fio */
  const hood = std({ map: canvasTex(256, 64, g => { g.fillStyle = '#2f5a3e'; g.fillRect(0, 0, 256, 64); for (let i = 0; i < 30; i++){ g.fillStyle = Math.random() < .5 ? '#9c9a94' : '#6b3c1c'; g.beginPath(); g.arc(Math.random() * 256, Math.random() * 64, 1 + Math.random() * 4, 0, 7); g.fill(); } }), roughness: .5, metalness: .4, side: THREE.DoubleSide });
  const hy = TY + 1.05;
  { const hg = new THREE.Group(), hm = new THREE.Mesh(new THREE.CylinderGeometry(.1, .25, .14, 4, 1, true), hood); hm.rotation.y = Math.PI / 4; hg.add(hm); hg.scale.set(1, 1, 3.6); hg.position.set(0, hy + .01, 0); scene.add(hg);
    const top = new THREE.Mesh(new THREE.BoxGeometry(.15, .01, 1.28), hood); top.position.set(0, hy + .08, 0); scene.add(top); }
  const bulbMat = std({ color: '#fff3d6', emissive: '#ffd79a', emissiveIntensity: 3 });
  for (const z of [-.42, .42]){
    add(new THREE.SphereGeometry(.035, 16, 12), bulbMat, 0, hy - .06, z);
    const sl = new THREE.SpotLight('#ffd9a6', 9, 4, .95, .55, 1.2); sl.position.set(0, hy - .05, z); sl.target.position.set(0, TY, z * 1.2);
    sl.castShadow = true; sl.shadow.mapSize.set(1024, 1024); sl.shadow.bias = -.0004; scene.add(sl, sl.target);
  }
  for (const z of [-.55, .55]) add(new THREE.CylinderGeometry(.003, .003, RH - hy, 4), std({ color: '#111' }), 0, (RH + hy) / 2, z);
  /* fio da gambiarra correndo pelo teto até a parede, com fita isolante */
  add(new THREE.CylinderGeometry(.004, .004, RX, 5), std({ color: '#ddd8cc' }), -RX / 2, RH - .01, .55, { rz: Math.PI / 2 });
  add(new THREE.CylinderGeometry(.009, .009, .05, 8), std({ color: '#0b0b0b', roughness: .4 }), -1.1, RH - .01, .55, { rz: Math.PI / 2 });

  /* tubo fluorescente na parede do balcão, com as pontas escurecidas */
  const fluo = std({ color: '#f4f8ff', emissive: '#e9f3ff', emissiveIntensity: 2.2 });
  const tube = add(new THREE.CylinderGeometry(.013, .013, 1.2, 10), fluo, -RX + .07, 2.45, -1.2, { rx: Math.PI / 2 });
  for (const z of [-1.78, -.62]) add(new THREE.CylinderGeometry(.0135, .0135, .06, 10), std({ color: '#3d3a35' }), -RX + .07, 2.45, z, { rx: Math.PI / 2 });
  box(.05, .04, 1.3, std({ color: '#d9d4c5' }), -RX + .03, 2.45, -1.2);
  const fl = new THREE.PointLight('#e6f0ff', 2.2, 5, 1.5); fl.position.set(-RX + .4, 2.3, -1.2); scene.add(fl);

  /* balcão revestido de azulejo, tampo de granito, estufa e pote de ovo colorido */
  const balT = wallTex(3, 1.05, { tileOnly: true, missing: 4 });
  box(.6, 1.05, 3, std({ map: balT, roughness: .8 }), -RX + .55, .525, -1.4);
  const granite = std({ map: canvasTex(256, 256, g => { g.fillStyle = '#3b3633'; g.fillRect(0, 0, 256, 256); for (let i = 0; i < 4000; i++){ g.fillStyle = ['#7a716a', '#1c1a19', '#a89d92', '#5b2e22'][i % 4]; g.fillRect(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 2, 1 + Math.random() * 2); } }), roughness: .35 });
  box(.72, .035, 3.08, granite, -RX + .58, 1.07, -1.4);
  const glass = new THREE.MeshPhysicalMaterial({ color: '#dfe9e6', transparent: true, opacity: .22, roughness: .05, metalness: 0 });
  box(.45, .34, .6, glass, -RX + .58, 1.26, -.55);
  box(.46, .02, .61, std({ color: '#b9b9b9', metalness: .6, roughness: .4 }), -RX + .58, 1.43, -.55);
  const fried = std({ color: '#b5661f', roughness: .7 });
  for (let i = 0; i < 7; i++){ const m = add(new THREE.ConeGeometry(.032, .07, 12), fried, -RX + .48 + (i % 2) * .16, 1.125, -.75 + i * .065); m.rotation.z = .2; }
  add(new THREE.CylinderGeometry(.09, .09, .28, 20), glass, -RX + .6, 1.23, -1.25);
  const eggs = ['#e5487a', '#2f6fd6', '#2fa14f', '#e8c22c', '#e5487a', '#7a49c8'];
  for (let i = 0; i < 9; i++){ const e = add(new THREE.SphereGeometry(.026, 12, 10), std({ color: eggs[i % 6], roughness: .6 }), -RX + .6 + Math.cos(i * 2.3) * .045, 1.12 + Math.floor(i / 3) * .055, -1.25 + Math.sin(i * 2.3) * .045); e.scale.y = 1.3; }
  /* prateleira de pinga e garrafas */
  const shelf = std({ color: '#5a3a22', roughness: .8 });
  for (const y of [1.55, 1.95]){
    box(.22, .025, 1.6, shelf, -RX + .11, y, -1.4);
    for (let i = 0; i < 9; i++){
      const z = -2.1 + i * .17 + (Math.random() - .5) * .04, kind = Math.random(), col = kind < .5 ? '#d9c27a' : kind < .8 ? '#2f5d2f' : '#e8e6dc';
      const bm = new THREE.MeshPhysicalMaterial({ color: col, transparent: true, opacity: .75, roughness: .1 });
      add(new THREE.CylinderGeometry(.035, .035, .2, 14), bm, -RX + .11, y + .115, z);
      add(new THREE.CylinderGeometry(.012, .03, .08, 12), bm, -RX + .11, y + .255, z);
      if (Math.random() < .7) add(new THREE.PlaneGeometry(.05, .07), std({ color: ['#f2ead2', '#c33b2c', '#e6d07a'][i % 3], roughness: .9 }), -RX + .147, y + .11, z, { ry: Math.PI / 2 });
    }
  }

  /* geladeira de porta de vidro com garrafas de 600 ml; ferrugem embaixo */
  const fr = std({ map: canvasTex(128, 256, g => { g.fillStyle = '#e8e6df'; g.fillRect(0, 0, 128, 256); for (let i = 0; i < 26; i++){ const x = Math.random() * 128, y = 200 + Math.random() * 56, r = 3 + Math.random() * 12, gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(130,60,20,.8)'); gr.addColorStop(1, 'rgba(130,60,20,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); } g.fillStyle = 'rgba(0,0,0,.06)'; for (let i = 0; i < 12; i++) g.fillRect(Math.random() * 128, Math.random() * 200, 10 + Math.random() * 20, 6 + Math.random() * 10); }), roughness: .5 });
  const fx = RX - .4, fz = -RZ + .45;
  box(.7, 1.9, .65, fr, fx, .95, fz, { shadow: true });
  box(.56, 1.45, .02, glass, fx, 1.05, fz + .335);
  const inside = new THREE.PointLight('#dff2ff', .6, 1.2); inside.position.set(fx, 1.3, fz + .2); scene.add(inside);
  const brown = new THREE.MeshPhysicalMaterial({ color: '#4a2408', roughness: .15, transparent: true, opacity: .92 });
  for (let r = 0; r < 4; r++) for (let i = 0; i < 6; i++){ add(new THREE.CylinderGeometry(.038, .038, .2, 12), brown, fx - .22 + i * .088, .45 + r * .36, fz + .2); add(new THREE.CylinderGeometry(.013, .036, .08, 10), brown, fx - .22 + i * .088, .59 + r * .36, fz + .2); }
  for (let r = 0; r < 4; r++) box(.56, .01, .45, std({ color: '#999', metalness: .6 }), fx, .345 + r * .36, fz + .05);

  /* mesa e cadeiras de plástico vermelhas (sem marca), copo americano e garrafa de 600 */
  const plastic = std({ color: '#b51f1c', roughness: .55 });
  function chair(x, z, ry, y0 = 0){
    const g = new THREE.Group(); g.position.set(x, y0, z); g.rotation.y = ry; scene.add(g);
    const a = (geo, px, py, pz, rx = 0) => { const m = new THREE.Mesh(geo, plastic); m.position.set(px, py, pz); m.rotation.x = rx; m.castShadow = true; g.add(m); };
    a(new THREE.BoxGeometry(.44, .03, .42), 0, .44, 0);
    a(new THREE.BoxGeometry(.44, .4, .03), 0, .66, -.22, -.15);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const m = new THREE.Mesh(new THREE.BoxGeometry(.035, .45, .035), plastic); m.position.set(sx * .19, .22, sz * .18); m.rotation.z = sx * .08; m.rotation.x = -sz * .08; g.add(m); }
  }
  const tx = -1.75, tz = 2.45;
  box(.7, .03, .7, plastic, tx, .72, tz, { shadow: true });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(.04, .71, .04, plastic, tx + sx * .3, .355, tz + sz * .3);
  chair(tx, tz - .55, 0); chair(tx - .55, tz, Math.PI / 2);
  for (let i = 0; i < 4; i++) chair(RX - .35, 1.1, -Math.PI / 2, i * .045);
  add(new THREE.CylinderGeometry(.038, .038, .21, 14), brown, tx - .1, .84, tz); add(new THREE.CylinderGeometry(.013, .036, .09, 12), brown, tx - .1, .99, tz);
  const copo = new THREE.MeshPhysicalMaterial({ color: '#f3f0e4', transparent: true, opacity: .35, roughness: .05, flatShading: true });
  for (const [x, z] of [[tx + .12, tz - .1], [tx + .05, tz + .14]]){
    add(new THREE.CylinderGeometry(.034, .028, .1, 12), copo, x, .785, z);
    add(new THREE.CylinderGeometry(.03, .026, .06, 12), std({ color: '#e0a526', roughness: .2 }), x, .765, z);
    add(new THREE.CylinderGeometry(.031, .031, .015, 12), std({ color: '#f6f0dc', roughness: .9 }), x, .8, z);
  }
  /* engradados empilhados */
  const crateMat = std({ color: '#d8a51c', roughness: .6 });
  for (let i = 0; i < 3; i++){
    const y = .14 + i * .29, x = RX - .3, z = -2.45;
    box(.36, .27, .52, crateMat, x, y, z, { shadow: true });
    if (i === 2) for (let a = 0; a < 4; a++) for (let b2 = 0; b2 < 6; b2++) if ((a * 6 + b2) % 7 !== 3) add(new THREE.CylinderGeometry(.014, .014, .03, 8), std({ color: '#c7c2b4', metalness: .6, roughness: .3 }), x - .12 + a * .08, y + .2, z - .21 + b2 * .084);
  }

  /* espada-de-são-jorge numa lata de tinta reaproveitada */
  add(new THREE.CylinderGeometry(.15, .15, .34, 20), std({ map: canvasTex(128, 64, g => { g.fillStyle = '#b8bcbf'; g.fillRect(0, 0, 128, 64); g.fillStyle = '#d8d2c0'; g.fillRect(0, 18, 128, 26); g.fillStyle = 'rgba(120,60,20,.5)'; for (let i = 0; i < 20; i++) g.fillRect(Math.random() * 128, Math.random() * 64, 3, 3); g.fillStyle = 'rgba(90,140,170,.8)'; g.fillRect(0, 0, 128, 5); }), metalness: .4, roughness: .5 }), -RX + .3, .17, RZ - .4);
  const leaf = std({ map: canvasTex(16, 128, g => { g.fillStyle = '#c9b74a'; g.fillRect(0, 0, 16, 128); g.fillStyle = '#2b4a26'; g.fillRect(2, 0, 12, 128); for (let y = 0; y < 128; y += 9){ g.fillStyle = '#5e7f45'; g.fillRect(3, y, 10, 3); } }), side: THREE.DoubleSide, roughness: .7 });
  for (let i = 0; i < 7; i++){ const h = .5 + Math.random() * .35, m = add(new THREE.PlaneGeometry(.05, h), leaf, -RX + .3 + Math.cos(i * 2) * .05, .34 + h / 2, RZ - .4 + Math.sin(i * 2) * .05, { ry: i * .9 }); m.rotation.z = (Math.random() - .5) * .25; }

  /* porta-tacos na parede, com um faltando */
  const pr = std({ color: '#4b2a18', roughness: .8 });
  box(.04, .05, .7, pr, RX - .02, .55, -.4); box(.04, .05, .7, pr, RX - .02, 1.5, -.4);
  for (let i = 0; i < 5; i++){ if (i === 2) continue; add(new THREE.CylinderGeometry(.007, .014, 1.42, 10), std({ color: i % 2 ? '#d4b27a' : '#c49a5e', roughness: .5 }), RX - .05, .85, -.65 + i * .125, { rz: .03 }); }

  /* TV de tubo no suporte, passando futebol */
  const tvx = RX - .35, tvy = 2.25, tvz = -1.6;
  box(.5, .03, .4, std({ color: '#222', metalness: .5 }), tvx, tvy - .23, tvz);
  box(.04, .03, .45, std({ color: '#222', metalness: .5 }), RX - .03, tvy - .23, tvz);
  const tv = box(.46, .4, .42, std({ color: '#2a2a2a', roughness: .5 }), tvx, tvy, tvz, { ry: -.35 });
  const tvC = document.createElement('canvas'); tvC.width = 160; tvC.height = 120; const tg = tvC.getContext('2d');
  const tvT = new THREE.CanvasTexture(tvC); tvT.colorSpace = THREE.SRGBColorSpace;
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(.36, .28), new THREE.MeshBasicMaterial({ map: tvT })); scr.position.set(0, .02, -.215); scr.rotation.y = Math.PI; tv.add(scr);
  const tvl = new THREE.PointLight('#9fd0a0', .5, 2.2); tvl.position.set(tvx - .5, tvy, tvz + .25); scene.add(tvl);
  const players = Array.from({ length: 16 }, (_, i) => ({ x: 20 + Math.random() * 120, y: 25 + Math.random() * 80, t: i < 8 ? '#e33' : '#fff' }));
  let tvAcc = 0, bx = 80, by = 65;
  function drawTv(){
    for (let i = 0; i < 8; i++){ tg.fillStyle = i % 2 ? '#2c7a35' : '#33873d'; tg.fillRect(i * 20, 0, 20, 120); }
    tg.strokeStyle = 'rgba(255,255,255,.7)'; tg.lineWidth = 1; tg.strokeRect(8, 18, 144, 96); tg.beginPath(); tg.moveTo(80, 18); tg.lineTo(80, 114); tg.stroke(); tg.beginPath(); tg.arc(80, 66, 14, 0, 7); tg.stroke();
    bx += (Math.random() - .5) * 8; by += (Math.random() - .5) * 6; bx = Math.max(15, Math.min(145, bx)); by = Math.max(25, Math.min(108, by));
    for (const p of players){ p.x += (bx - p.x) * .05 + (Math.random() - .5) * 3; p.y += (by - p.y) * .03 + (Math.random() - .5) * 3; tg.fillStyle = p.t; tg.fillRect(p.x, p.y, 3, 5); }
    tg.fillStyle = '#fff'; tg.fillRect(bx, by, 2, 2);
    tg.fillStyle = 'rgba(0,0,0,.75)'; tg.fillRect(4, 3, 62, 12); tg.fillStyle = '#fff'; tg.font = 'bold 9px monospace'; tg.fillText('CAS 1 x 1 VIS', 7, 12);
    tg.fillStyle = 'rgba(0,0,0,.18)'; for (let y = 0; y < 120; y += 2) tg.fillRect(0, y, 160, 1);
    tvT.needsUpdate = true;
  }
  drawTv();

  /* ventilador de parede, encardido, balançando */
  const fan = new THREE.Group(); fan.position.set(-RX + .25, 2.35, 1.2); scene.add(fan);
  const fanMat = std({ color: '#cfc8b5', roughness: .6 });
  box(.08, .1, .08, fanMat, -RX + .04, 2.35, 1.2);
  const head = new THREE.Group(); fan.add(head);
  const mot = new THREE.Mesh(new THREE.CylinderGeometry(.06, .07, .14, 16), fanMat); mot.rotation.z = Math.PI / 2; head.add(mot);
  const cage = new THREE.Mesh(new THREE.TorusGeometry(.2, .006, 6, 32), std({ color: '#8f8a7c', metalness: .5 })); cage.rotation.y = Math.PI / 2; cage.position.x = .14; head.add(cage);
  const blades = new THREE.Group(); blades.position.x = .13; head.add(blades);
  for (let i = 0; i < 3; i++){ const b = new THREE.Mesh(new THREE.BoxGeometry(.01, .17, .07), std({ color: '#d9d3bf', transparent: true, opacity: .8 })); b.position.y = .09; const piv = new THREE.Group(); piv.rotation.x = i * Math.PI * 2 / 3; piv.add(b); blades.add(piv); }

  /* placas escritas à mão e avisos obrigatórios */
  const signs = [
    { t: ['FIADO', 'SÓ AMANHÃ'], w: .5, h: .32, bg: '#d8c39a', fg: '#b3140f', at: [-RX + .01, 1.85, .35], ry: Math.PI / 2, rot: -.05, hand: true },
    { t: ['PROIBIDO SENTAR', 'NA MESA DE SINUCA'], w: .62, h: .26, bg: '#efe9d9', fg: '#1f3f9c', at: [RX - .01, 1.75, .75], ry: -Math.PI / 2, rot: .04, hand: true },
    { t: ['PREÇOS', 'CERVEJA 600 ML ..... R$ 12,00', 'PINGA (DOSE) ....... R$ 4,00', 'REFRI LATA ......... R$ 6,00', 'OVO COLORIDO ....... R$ 3,00', 'TORRESMO ........... R$ 15,00', 'FICHA DA SINUCA .... R$ 3,00'], w: .8, h: .62, bg: '#20302a', fg: '#efeee6', at: [-.9, 1.75, -RZ + .01], ry: 0, rot: .01, chalk: true },
    { t: ['É PROIBIDA A VENDA DE', 'BEBIDAS ALCOÓLICAS A', 'MENORES DE 18 ANOS'], w: .42, h: .3, bg: '#f6f4ee', fg: '#151515', at: [.35, 1.7, -RZ + .01], ry: 0, rot: 0, print: true },
    { t: ['ACEITAMOS', 'PIX'], w: .26, h: .36, bg: '#ffffff', fg: '#0f7a64', at: [-RX + .58, 1.27, -1.95], ry: Math.PI / 2, rot: 0, pix: true, stand: true },
    { t: ['DEPÓSITO SÃO JOSÉ', 'MATERIAL DE CONSTRUÇÃO', '2026'], w: .34, h: .5, bg: '#f3efe2', fg: '#1d4f9a', at: [1.2, 1.55, -RZ + .01], ry: 0, rot: .02, cal: true },
    { t: ['PROIBIDO FUMAR', 'NESTE AMBIENTE'], w: .36, h: .22, bg: '#f6f4ee', fg: '#c01818', at: [RX - .01, 1.9, 2.3], ry: -Math.PI / 2, rot: 0, print: true }
  ];
  for (const s of signs){
    const tex = canvasTex(Math.round(s.w * 700), Math.round(s.h * 700), g => signDraw(g, s, Math.round(s.w * 700), Math.round(s.h * 700)));
    const m = add(new THREE.PlaneGeometry(s.w, s.h), std({ map: tex, roughness: .9, side: THREE.DoubleSide }), ...s.at, { ry: s.ry });
    m.rotation.z = s.rot; if (s.stand) m.rotation.y = Math.PI / 2;
  }
  /* bandeirinha de festa junina esquecida desde junho, atravessando o teto */
  const flagCols = ['#e63b2e', '#f2c12e', '#2e7de6', '#3cb54a', '#f07bd0'];
  for (let i = 0; i < 18; i++){
    const x = -RX + .3 + i * .32, sag = Math.sin(i / 17 * Math.PI) * .25, f = new THREE.Mesh(new THREE.PlaneGeometry(.12, .16), std({ color: flagCols[i % 5], side: THREE.DoubleSide, roughness: .9 }));
    f.position.set(x, RH - .18 - sag, 1.9); f.rotation.z = (Math.random() - .5) * .3; scene.add(f);
  }

  let flick = 0;
  return {
    tick(dt, now){
      /* fluorescente piscando de vez em quando */
      if (flick > 0){ flick -= dt; const on = Math.random() < .5; fluo.emissiveIntensity = on ? 2.2 : .3; fl.intensity = on ? 2.2 : .2; }
      else { fluo.emissiveIntensity = 2.2; fl.intensity = 2.2; if (Math.random() < dt * .06) flick = .35 + Math.random() * .5; }
      blades.rotation.x += dt * 22; head.rotation.y = Math.PI + Math.sin(now * .4) * .6;
      tvAcc += dt; if (tvAcc > .12){ tvAcc = 0; drawTv(); tvl.intensity = .4 + Math.random() * .2; }
    }
  };
}

function signDraw(g, s, w, h){
  g.fillStyle = s.bg; g.fillRect(0, 0, w, h);
  /* papel ou papelão gasto, com fita e sujeira */
  for (let i = 0; i < 400; i++){ g.fillStyle = `rgba(80,60,30,${Math.random() * .06})`; g.fillRect(Math.random() * w, Math.random() * h, 3, 3); }
  const gr = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * .3, w / 2, h / 2, Math.max(w, h) * .75); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(90,60,20,.35)'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
  g.fillStyle = s.fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  if (s.chalk){
    g.strokeStyle = '#5b3a22'; g.lineWidth = 14; g.strokeRect(0, 0, w, h);
    g.font = '900 34px Archivo, sans-serif'; g.fillText(s.t[0], w / 2, 40);
    g.font = '600 21px "JetBrains Mono", monospace'; g.textAlign = 'left';
    s.t.slice(1).forEach((l, i) => { g.globalAlpha = .82 + Math.random() * .18; g.fillText(l, 34, 92 + i * 52); }); g.globalAlpha = 1;
    g.fillStyle = 'rgba(255,255,255,.07)'; for (let i = 0; i < 30; i++) g.fillRect(Math.random() * w, Math.random() * h, 40 + Math.random() * 80, 6);
    return;
  }
  if (s.pix){
    g.font = '800 26px Archivo, sans-serif'; g.fillText(s.t[0], w / 2, 26); g.font = '900 40px Archivo, sans-serif'; g.fillText(s.t[1], w / 2, 64);
    /* padrão decorativo, não é um QR de verdade */
    const q = 9, sz = Math.floor((w - 40) / q); g.fillStyle = '#111';
    for (let i = 0; i < q; i++) for (let j = 0; j < q; j++) if ((i * 7 + j * 3 + i * j) % 3 === 0) g.fillRect(20 + i * sz, 96 + j * sz, sz, sz);
    return;
  }
  if (s.cal){
    g.font = '800 17px Archivo, sans-serif'; g.fillText(s.t[0], w / 2, 24); g.font = '600 12px Archivo, sans-serif'; g.fillText(s.t[1], w / 2, 44);
    g.fillStyle = '#c4c0b2'; g.fillRect(14, 58, w - 28, 120); g.fillStyle = '#1d4f9a'; g.font = '900 30px Archivo, sans-serif'; g.fillText('DEZEMBRO', w / 2, 200); g.font = '800 22px Archivo'; g.fillText(s.t[2], w / 2, 228);
    g.font = '600 12px "JetBrains Mono", monospace'; g.fillStyle = '#222';
    for (let d = 1; d <= 31; d++){ const c = (d + 1) % 7, r = Math.floor((d + 1) / 7); g.fillText(String(d), 26 + c * ((w - 40) / 7), 256 + r * 20); }
    return;
  }
  const n = s.t.length, fs = Math.min(h / (n + .6), w / Math.max(...s.t.map(l => l.length)) * 1.6);
  s.t.forEach((l, i) => {
    g.save(); g.translate(w / 2, h / 2 + (i - (n - 1) / 2) * fs * 1.05);
    if (s.hand){ g.rotate((Math.random() - .5) * .06); g.font = `900 ${fs * .86}px Archivo, sans-serif`; g.globalAlpha = .9; }
    else g.font = `800 ${fs * .7}px Archivo, sans-serif`;
    g.fillText(l, 0, 0); g.restore();
  });
  g.fillStyle = 'rgba(230,225,200,.55)'; g.fillRect(w / 2 - 30, -4, 60, 18);
}

/* parede: azulejo branco 15x15 até 1,60 m com faixa decorada, peças faltando e trincadas, tinta verde-água descascando por cima */
function wallTex(wm, hm, o = {}){
  const ppm = 200, w = Math.round(wm * ppm), h = Math.round(hm * ppm);
  return canvasTex(w, h, g => {
    const tileTop = o.tileOnly ? 0 : h - 1.6 * ppm, ts = .15 * ppm;
    if (!o.tileOnly){
      g.fillStyle = '#8db5a6'; g.fillRect(0, 0, w, tileTop);
      for (let i = 0; i < 3000; i++){ g.fillStyle = `rgba(${Math.random() < .5 ? '0,0,0' : '255,255,255'},${Math.random() * .05})`; g.fillRect(Math.random() * w, Math.random() * tileTop, 3, 3); }
      /* descascado: aparece a tinta rosa antiga e o reboco */
      for (let i = 0; i < 9; i++){
        const x = Math.random() * w, y = Math.random() * tileTop * .9, r = 20 + Math.random() * 70;
        g.fillStyle = Math.random() < .5 ? '#d9b8b0' : '#efe9dc'; blob(g, x, y, r);
        g.fillStyle = '#9a958b'; blob(g, x + 4, y + 3, r * .55);
      }
      if (o.brick){
        /* reboco caído mostrando tijolo baiano */
        const bx = w * (.15 + Math.random() * .6), by = tileTop * .25, bw = 170, bh = 120;
        g.save(); g.beginPath(); blobPath(g, bx, by, 90); g.clip();
        g.fillStyle = '#9a958b'; g.fillRect(bx - 120, by - 120, 240, 240);
        for (let r = 0; r < 8; r++) for (let c = -1; c < 4; c++){ const x = bx - bw / 2 + c * 58 + (r % 2) * 29, y = by - bh / 2 + r * 22; g.fillStyle = `hsl(${16 + Math.random() * 6},${55 + Math.random() * 10}%,${42 + Math.random() * 8}%)`; g.fillRect(x, y, 54, 18); g.fillStyle = 'rgba(60,25,10,.55)'; for (let k = 0; k < 4; k++) g.fillRect(x + 6 + k * 12, y + 6, 7, 6); }
        g.restore();
      }
      /* infiltração */
      const sx = Math.random() * w, st = o.stain ?? .5; const gr = g.createRadialGradient(sx, 0, 10, sx, 0, 260); gr.addColorStop(0, `rgba(90,70,40,${.55 * st})`); gr.addColorStop(.7, `rgba(80,60,30,${.3 * st})`); gr.addColorStop(1, 'rgba(80,60,30,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, tileTop);
    }
    /* azulejos */
    g.fillStyle = '#b9b3a6'; g.fillRect(0, tileTop, w, h - tileTop);
    const rows = Math.ceil((h - tileTop) / ts), cols = Math.ceil(w / ts), missing = new Set();
    for (let i = 0; i < (o.missing || 6); i++) missing.add(`${Math.floor(Math.random() * cols)},${Math.floor(Math.random() * rows)}`);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++){
      const x = c * ts, y = tileTop + r * ts;
      if (missing.has(`${c},${r}`)){ g.fillStyle = '#8a857b'; g.fillRect(x + 1, y + 1, ts - 2, ts - 2); for (let k = 0; k < 30; k++){ g.fillStyle = 'rgba(0,0,0,.15)'; g.fillRect(x + Math.random() * ts, y + Math.random() * ts, 2, 2); } continue; }
      const l = 86 + Math.random() * 5; g.fillStyle = `hsl(45,${12 + Math.random() * 8}%,${l}%)`; g.fillRect(x + 1.5, y + 1.5, ts - 3, ts - 3);
      if (r === 0 && !o.tileOnly){ g.fillStyle = '#2d5aa8'; g.fillRect(x + 1.5, y + 1.5, ts - 3, ts - 3); g.fillStyle = '#e8e3d6'; g.beginPath(); g.arc(x + ts / 2, y + ts / 2, ts * .28, 0, 7); g.fill(); g.fillStyle = '#2d5aa8'; g.beginPath(); g.arc(x + ts / 2, y + ts / 2, ts * .12, 0, 7); g.fill(); }
      g.fillStyle = 'rgba(255,255,255,.25)'; g.fillRect(x + 3, y + 3, ts * .5, 2);
      if (Math.random() < .05){ g.strokeStyle = 'rgba(40,35,30,.6)'; g.lineWidth = 1; g.beginPath(); let px = x + Math.random() * ts, py = y; g.moveTo(px, py); for (let k = 0; k < 4; k++){ px += (Math.random() - .5) * ts * .5; py += ts / 4; g.lineTo(px, py); } g.stroke(); }
      if (Math.random() < .03){ g.fillStyle = '#9b968c'; g.beginPath(); g.moveTo(x + ts, y); g.lineTo(x + ts - 8, y); g.lineTo(x + ts, y + 10); g.fill(); }
    }
    /* encardido perto do chão e respingos */
    const gr2 = g.createLinearGradient(0, h - 140, 0, h); gr2.addColorStop(0, 'rgba(50,40,25,0)'); gr2.addColorStop(1, 'rgba(50,40,25,.45)'); g.fillStyle = gr2; g.fillRect(0, h - 140, w, 140);
    for (let i = 0; i < 60; i++){ g.fillStyle = `rgba(60,45,20,${Math.random() * .2})`; g.beginPath(); g.arc(Math.random() * w, h - Math.random() * 200, 1 + Math.random() * 4, 0, 7); g.fill(); }
  });
}
function blobPath(g, x, y, r){ g.moveTo(x + r, y); for (let a = 0; a <= 6.3; a += .35){ const rr = r * (.65 + Math.random() * .45); g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr * .8); } g.closePath(); }
function blob(g, x, y, r){ g.beginPath(); blobPath(g, x, y, r); g.fill(); }

/* ================================================================
   A MESA: de bar, de ficha, madeira escura lascada, pano verde gasto
   ================================================================ */
function buildTable(scene){
  const bw = TW + 2 * CB, bl = TL + 2 * CB;
  /* pano: verde desbotado, mais gasto no meio e no D, giz azul, mancha de cerveja, furinhos de brasa antiga, rasgo remendado com fita */
  const CW = 1024, CH = Math.round(1024 * bl / bw);
  const X = x => (x + bw / 2) / bw * CW, Z = z => (z + bl / 2) / bl * CH, S = v => v / bw * CW;
  const felt = canvasTex(CW, CH, g => {
    g.fillStyle = '#1d6a3b'; g.fillRect(0, 0, CW, CH);
    const wear = (x, z, r, a) => { const gr = g.createRadialGradient(X(x), Z(z), 0, X(x), Z(z), S(r)); gr.addColorStop(0, `rgba(120,170,110,${a})`); gr.addColorStop(1, 'rgba(120,170,110,0)'); g.fillStyle = gr; g.fillRect(0, 0, CW, CH); };
    wear(0, 0, .7, .22); wear(0, ZB + .1, .35, .28); wear(0, -TL / 4, .3, .18); wear(SPOTS[1][0], SPOTS[1][1], .2, .15);
    for (let i = 0; i < 60000; i++){ g.fillStyle = `rgba(${Math.random() < .5 ? '0,0,0' : '200,230,190'},${Math.random() * .07})`; g.fillRect(Math.random() * CW, Math.random() * CH, 1.5, 1.5); }
    for (let i = 0; i < 120; i++){ g.strokeStyle = 'rgba(160,200,150,.05)'; g.lineWidth = 1; const x = Math.random() * CW; g.beginPath(); g.moveTo(x, Math.random() * CH); g.lineTo(x + (Math.random() - .5) * 10, Math.random() * CH); g.stroke(); }
    const edge = g.createLinearGradient(0, 0, S(.12), 0); edge.addColorStop(0, 'rgba(0,0,0,.35)'); edge.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = edge; g.fillRect(0, 0, S(.12), CH);
    g.save(); g.translate(CW, 0); g.scale(-1, 1); g.fillStyle = edge; g.fillRect(0, 0, S(.12), CH); g.restore();
    /* giz azul perto das caçapas e onde se apoia a mão */
    for (const [px, pz] of POCKETS) for (let i = 0; i < 6; i++){ const x = X(px * .9 + (Math.random() - .5) * .1), y = Z(pz * .94 + (Math.random() - .5) * .1), r = 6 + Math.random() * 16, gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(50,110,220,.28)'); gr.addColorStop(1, 'rgba(50,110,220,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); }
    /* mancha de copo e de cerveja derramada */
    g.strokeStyle = 'rgba(70,50,15,.35)'; g.lineWidth = 3; g.beginPath(); g.arc(X(-TW / 2 + .07), Z(.45), S(.034), 0, 7); g.stroke();
    { const x = X(.28), y = Z(.62), gr = g.createRadialGradient(x, y, 0, x, y, S(.09)); gr.addColorStop(0, 'rgba(60,55,15,.3)'); gr.addColorStop(.85, 'rgba(60,55,15,.22)'); gr.addColorStop(1, 'rgba(50,40,10,0)'); g.fillStyle = gr; g.save(); g.translate(x, y); g.scale(1.4, 1); g.translate(-x, -y); g.fillRect(x - 200, y - 200, 400, 400); g.restore(); }
    /* furinhos de cigarro de antes da lei antifumo */
    for (const [x, z] of [[-.31, -.62], [.4, .15], [-.12, .78]]){ const cx = X(x), cy = Z(z); g.fillStyle = 'rgba(70,45,20,.55)'; g.beginPath(); g.arc(cx, cy, 6, 0, 7); g.fill(); g.fillStyle = '#20150c'; g.beginPath(); g.arc(cx, cy, 2.6, 0, 7); g.fill(); }
    /* rasgo remendado com fita */
    { const x = X(-.3), y = Z(-.15); g.strokeStyle = '#0f2a17'; g.lineWidth = 2.2; g.beginPath(); g.moveTo(x - 30, y - 8); g.lineTo(x - 5, y + 2); g.lineTo(x + 34, y - 3); g.stroke(); g.save(); g.translate(x, y); g.rotate(-.05); g.fillStyle = 'rgba(235,240,220,.2)'; g.fillRect(-46, -12, 92, 22); g.strokeStyle = 'rgba(255,255,255,.25)'; g.lineWidth = 1; g.strokeRect(-46, -12, 92, 22); g.restore(); }
    /* linha de saída, D e marcas, já meio apagadas */
    g.strokeStyle = 'rgba(235,240,230,.42)'; g.lineWidth = 2;
    for (let x = -TW / 2; x < TW / 2; x += .03){ g.globalAlpha = .4 + Math.random() * .6; g.beginPath(); g.moveTo(X(x), Z(ZB)); g.lineTo(X(x + .03), Z(ZB)); g.stroke(); }
    g.globalAlpha = .8; g.beginPath(); g.arc(X(0), Z(ZB), S(DR), 0, Math.PI); g.stroke(); g.globalAlpha = 1;
    g.fillStyle = 'rgba(240,240,235,.75)'; for (const k of [1, 2, 3, 4, 5, 6, 7]){ g.beginPath(); g.arc(X(SPOTS[k][0]), Z(SPOTS[k][1]), 3, 0, 7); g.fill(); }
  });
  /* leito do pano com os buracos das caçapas */
  const shape = new THREE.Shape(); shape.moveTo(-bw / 2, -bl / 2); shape.lineTo(bw / 2, -bl / 2); shape.lineTo(bw / 2, bl / 2); shape.lineTo(-bw / 2, bl / 2); shape.closePath();
  const PR = [.064, .064, .058, .058, .064, .064];
  POCKETS.forEach(([x, z], i) => { const h = new THREE.Path(); h.absarc(x, -z, PR[i], 0, Math.PI * 2, true); shape.holes.push(h); });
  const fg = new THREE.ShapeGeometry(shape, 24), pos = fg.attributes.position, uv = fg.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + bw / 2) / bw, (pos.getY(i) + bl / 2) / bl);
  const feltMat = new THREE.MeshStandardMaterial({ map: felt, roughness: .97 });
  const bed = new THREE.Mesh(fg, feltMat); bed.rotation.x = -Math.PI / 2; bed.position.y = TY; bed.receiveShadow = true; scene.add(bed);
  /* bolsas das caçapas (couro escuro com rede) */
  const pocketMat = new THREE.MeshStandardMaterial({ color: '#17110c', roughness: .9, side: THREE.DoubleSide });
  POCKETS.forEach(([x, z], i) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(PR[i], PR[i] * .7, .14, 20, 1, true), pocketMat); m.position.set(x, TY - .07, z); scene.add(m); const b = new THREE.Mesh(new THREE.CircleGeometry(PR[i] + .002, 24), new THREE.MeshBasicMaterial({ color: '#060403' })); b.rotation.x = -Math.PI / 2; b.position.set(x, TY - .004, z); scene.add(b); });
  /* tabelas (borracha forrada) */
  const cushMat = new THREE.MeshStandardMaterial({ map: felt, color: '#c9dcc9', roughness: .95 });
  const CM = .066, MM = .058, cw = .045, ch = .038;
  const cush = (w, d, x, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, ch, d), cushMat); m.position.set(x, TY + ch / 2, z); m.receiveShadow = true; m.castShadow = true; scene.add(m); };
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) cush(cw, TL / 2 - CM - MM, sx * (TW / 2 + cw / 2), sz * (MM + (TL / 2 - CM - MM) / 2));
  for (const sz of [-1, 1]) cush(TW - 2 * CM, cw, 0, sz * (TL / 2 + cw / 2));
  /* madeira das bordas: polígono que contorna as caçapas */
  const wood = woodTex();
  const railMat = new THREE.MeshStandardMaterial({ map: wood, roughness: .55 });
  const RW = .15, IB = .082, RH2 = .05;
  const rb = (w, d, x, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, RH2, d), railMat); m.position.set(x, TY + RH2 / 2, z); m.castShadow = true; m.receiveShadow = true; scene.add(m); };
  /* faixa de fora, inteira, e faixa de dentro entre as caçapas */
  for (const s2 of [-1, 1]){
    rb(RW - IB, TL + 2 * RW, s2 * (TW / 2 + (IB + RW) / 2), 0);
    rb(TW + 2 * IB, RW - IB, 0, s2 * (TL / 2 + (IB + RW) / 2));
    for (const sz of [-1, 1]) rb(IB - cw, TL / 2 - .042 - .056, s2 * (TW / 2 + (cw + IB) / 2), sz * (.056 + (TL / 2 - .042 - .056) / 2));
    rb(TW - 2 * .042, IB - cw, 0, s2 * (TL / 2 + (cw + IB) / 2));
  }
  /* marcadores de madrepérola: dois já caíram */
  const dia = new THREE.MeshStandardMaterial({ color: '#efe8d8', roughness: .3 }), holeM = new THREE.MeshStandardMaterial({ color: '#1a0e07' });
  const marks = [];
  for (const sx of [-1, 1]) for (const k of [-3, -2, -1, 1, 2, 3]) marks.push([sx * (TW / 2 + RW * .62), k * TL / 8]);
  for (const sz of [-1, 1]) for (const k of [-1, 0, 1]) marks.push([k * TW / 4, sz * (TL / 2 + RW * .62)]);
  marks.forEach(([x, z], i) => { const m = new THREE.Mesh(new THREE.CircleGeometry(.007, 10), i === 4 || i === 13 ? holeM : dia); m.rotation.x = -Math.PI / 2; m.position.set(x, TY + .0505, z); scene.add(m); });
  /* saia e gabinete de fórmica lascada, pés e o cofre de ficha */
  const skirt = new THREE.Mesh(new THREE.BoxGeometry(TW + 2 * RW, .17, TL + 2 * RW), railMat); skirt.position.set(0, TY - .095, 0); skirt.castShadow = true; scene.add(skirt);
  const form = new THREE.MeshStandardMaterial({ map: canvasTex(512, 256, g => {
    g.fillStyle = '#3d2a1e'; g.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 300; i++){ g.strokeStyle = `rgba(20,10,5,${Math.random() * .3})`; g.beginPath(); const y = Math.random() * 256; g.moveTo(0, y); g.lineTo(512, y + (Math.random() - .5) * 8); g.stroke(); }
    for (let i = 0; i < 26; i++){ g.fillStyle = '#b89a76'; blob(g, Math.random() * 512, Math.random() < .5 ? 250 - Math.random() * 20 : Math.random() * 256, 2 + Math.random() * 8); }
    for (let i = 0; i < 40; i++){ g.strokeStyle = 'rgba(220,200,170,.25)'; g.beginPath(); const x = Math.random() * 512, y = Math.random() * 256; g.moveTo(x, y); g.lineTo(x + (Math.random() - .5) * 60, y + (Math.random() - .5) * 10); g.stroke(); }
  }), roughness: .6 });
  const cab = new THREE.Mesh(new THREE.BoxGeometry(TW - .05, .56, TL - .3), form); cab.position.set(0, .07 + .28 + .03, 0); cab.castShadow = true; cab.receiveShadow = true; scene.add(cab);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]){ const f = new THREE.Mesh(new THREE.BoxGeometry(.12, .1, .12), form); f.position.set(sx * (TW / 2 - .1), .05, sz * (TL / 2 - .25)); scene.add(f); }
  /* calço de papelão dobrado embaixo de um pé (o chão é torto) */
  const calco = new THREE.Mesh(new THREE.BoxGeometry(.13, .012, .09), new THREE.MeshStandardMaterial({ color: '#a8875a', roughness: 1 })); calco.position.set(TW / 2 - .1, .006, TL / 2 - .25); scene.add(calco);
  const chrome = new THREE.MeshStandardMaterial({ color: '#b8bcc2', metalness: .85, roughness: .35 });
  const plate = new THREE.Mesh(new THREE.BoxGeometry(.22, .14, .012), chrome); plate.position.set(0, .48, -(TL - .3) / 2 - .006); scene.add(plate);
  const slot = new THREE.Mesh(new THREE.BoxGeometry(.04, .006, .004), new THREE.MeshStandardMaterial({ color: '#050505' })); slot.position.set(0, .51, -(TL - .3) / 2 - .013); scene.add(slot);
  const lbl = new THREE.Mesh(new THREE.PlaneGeometry(.12, .035), new THREE.MeshStandardMaterial({ map: canvasTex(240, 70, g => { g.fillStyle = '#c9ccd0'; g.fillRect(0, 0, 240, 70); g.fillStyle = '#222'; g.font = '900 44px Archivo, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('FICHA', 120, 38); }), metalness: .5, roughness: .4 }));
  lbl.position.set(0, .455, -(TL - .3) / 2 - .0125); lbl.rotation.y = Math.PI; scene.add(lbl);
  /* giz azul na borda */
  const giz = new THREE.Mesh(new THREE.BoxGeometry(.022, .022, .022), new THREE.MeshStandardMaterial({ map: canvasTex(32, 32, g => { g.fillStyle = '#2a63c2'; g.fillRect(0, 0, 32, 32); g.fillStyle = '#d9d2c0'; g.fillRect(0, 0, 32, 6); }), roughness: 1 }));
  giz.position.set(TW / 2 + .11, TY + .061, .35); giz.rotation.y = .4; scene.add(giz);
}
function woodTex(){
  const t = canvasTex(512, 512, g => {
    g.fillStyle = '#4a2314'; g.fillRect(0, 0, 512, 512);
    for (let y = 0; y < 512; y += 2){ g.strokeStyle = `rgba(${Math.random() < .5 ? '25,10,4' : '110,55,30'},${.15 + Math.random() * .2})`; g.lineWidth = 1 + Math.random(); g.beginPath(); for (let x = 0; x <= 512; x += 16) g.lineTo(x, y + Math.sin(x * .02 + y * .13) * 3); g.stroke(); }
    for (let i = 0; i < 14; i++){ const x = Math.random() * 512, y = Math.random() * 512, r = 18 + Math.random() * 40, gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(150,100,60,.35)'); gr.addColorStop(1, 'rgba(150,100,60,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); }
    for (let i = 0; i < 30; i++){ g.fillStyle = '#b48858'; blob(g, Math.random() * 512, Math.random() * 512, 2 + Math.random() * 6); }
    for (let i = 0; i < 70; i++){ g.strokeStyle = 'rgba(230,200,160,.22)'; g.lineWidth = .8; g.beginPath(); const x = Math.random() * 512, y = Math.random() * 512; g.moveTo(x, y); g.lineTo(x + (Math.random() - .5) * 90, y + (Math.random() - .5) * 14); g.stroke(); }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}

function canvasTex(w, h, draw){
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'));
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
function injectCss(){
  if (document.getElementById('sinuca-css')) return;
  const s = document.createElement('style'); s.id = 'sinuca-css';
  s.textContent = `
#sinuca{position:absolute;inset:0;z-index:4;background:#050505;overflow:hidden;border-radius:6px;user-select:none;-webkit-user-select:none}
#sinuca.hide{display:none}
#sinuca canvas{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none}
#sinuca .sn-top{position:absolute;top:0;left:0;right:0;display:flex;align-items:center;gap:12px;padding:10px 12px;z-index:3;background:linear-gradient(#050505e0,transparent);pointer-events:none}
#sinuca .sn-top button{pointer-events:auto}
#sinuca .sn-top button.on{background:#F2F2F2;color:#161616}
#sinuca .sn-logo{font:900 22px/1 Archivo,sans-serif;display:flex;flex-direction:column;gap:2px}
#sinuca .sn-logo small{font:600 10px/1 "JetBrains Mono",monospace;color:#9a9a9a;letter-spacing:.12em}
#sinuca .sn-sp{flex:1}
#sinuca .sn-score{display:flex;align-items:center;gap:8px;font:12px "JetBrains Mono",monospace;color:#888}
#sinuca .sn-score .pl{display:flex;align-items:baseline;gap:8px;padding:6px 10px;border-radius:6px;background:#161616e6;border:1px solid #2a2a2a}
#sinuca .sn-score .pl.turn{border-color:#fff;box-shadow:0 0 0 2px #ffffff30}
#sinuca .sn-score .nm{font:600 13px "IBM Plex Sans",sans-serif;color:#eee;max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#sinuca .sn-score b{font:900 20px Archivo,sans-serif;color:#fff}
#sinuca .sn-score small{color:#8a8a8a}
#sinuca .sn-bottom{position:absolute;left:12px;right:90px;bottom:12px;display:flex;flex-direction:column;gap:8px;align-items:flex-start;z-index:3;pointer-events:none}
#sinuca .sn-bottom>*{pointer-events:auto}
#sinuca .sn-phase{display:flex;align-items:center;gap:8px;font:600 14px "IBM Plex Sans",sans-serif;padding:8px 12px;background:#161616e6;border:1px solid #2a2a2a;border-radius:6px}
#sinuca .sn-phase:empty,#sinuca .sn-msg:empty,#sinuca .sn-help:empty{display:none}
#sinuca .sn-phase i{width:14px;height:14px;border-radius:50%;box-shadow:inset -2px -2px 4px #0007}
#sinuca .sn-balls{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
#sinuca .sn-balls button{width:32px;height:32px;border-radius:50%;border:2px solid transparent;background:radial-gradient(circle at 35% 30%,#ffffff70,var(--c) 45%,#000 140%);color:#fff;font:800 12px Archivo,sans-serif;text-shadow:0 1px 2px #000;cursor:pointer}
#sinuca .sn-balls button.sel{border-color:#fff;transform:scale(1.15)}
#sinuca .sn-balls button.no{opacity:.35}
#sinuca .sn-balls .tp.bad{color:#fff;background:#b3261ee0}
#sinuca .sn-balls .tp{font:12px "JetBrains Mono",monospace;color:#cfcfcf;background:#161616d0;padding:4px 8px;border-radius:4px}
#sinuca .sn-acts{display:flex;gap:8px}
#sinuca .sn-msg{font:13px "IBM Plex Sans",sans-serif;color:#d0d0d0;background:#0d0d0dd0;padding:6px 10px;border-radius:4px;max-width:100%}
#sinuca .sn-help{position:absolute;top:58px;left:12px;z-index:3;font:11px "JetBrains Mono",monospace;color:#9a9a9a;max-width:520px;background:#0d0d0db0;padding:5px 8px;border-radius:4px}
#sinuca .sn-power{position:absolute;right:18px;top:50%;transform:translateY(-50%);width:44px;height:min(52%,320px);border-radius:22px;background:#161616e6;border:1px solid #333;z-index:3;cursor:ns-resize;overflow:hidden;touch-action:none}
#sinuca .sn-power span{position:absolute;bottom:-26px;left:50%;transform:translateX(-50%);font:800 10px Archivo;letter-spacing:.1em;color:#999}
#sinuca .sn-power{overflow:visible}
#sinuca .sn-pfill{position:absolute;left:4px;right:4px;top:4px;height:0;border-radius:18px;background:linear-gradient(#5FB87A,#F5B700 60%,#E5484D);max-height:calc(100% - 8px)}
#sinuca .sn-spin{position:absolute;right:16px;bottom:16px;width:52px;height:52px;border-radius:50%;background:radial-gradient(circle at 40% 35%,#fff,#d8d2c0 70%,#9a9484);z-index:3;cursor:crosshair;box-shadow:0 4px 14px #000a}
#sinuca .sn-spin i{position:absolute;left:50%;top:50%;width:10px;height:10px;margin:-5px;border-radius:50%;background:#2a63c2;transition:transform .12s}
#sinuca .hide{display:none!important}
#sinuca .sn-btn{height:40px;padding:0 16px;border-radius:6px;border:1px solid #2f2f2f;background:#262626;color:#eee;font:800 14px Archivo,sans-serif;letter-spacing:.03em;cursor:pointer}
#sinuca .sn-btn:hover{background:#303030}
#sinuca .sn-btn:disabled{opacity:.45;cursor:default}
#sinuca .sn-btn.hot{background:#F2F2F2;color:#161616;border-color:#fff}
#sinuca .sn-mini{height:30px;padding:0 10px;border-radius:4px;border:1px solid #333;background:#161616cc;color:#aaa;font-size:12px;cursor:pointer}
#sinuca .sn-panel{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:5;background:#141414f2;border:1px solid #2a2a2a;border-radius:10px;padding:24px;width:min(420px,92%);text-align:center;box-shadow:0 30px 80px #000c;max-height:92%;overflow:auto}
#sinuca .sn-panel h2{font:900 38px/1 Archivo,sans-serif;margin:0 0 8px}
#sinuca .sn-panel p{color:#9a9a9a;margin:0 0 16px;font-size:14px}
#sinuca .sn-panel ul{list-style:none;padding:0;margin:0 0 16px;text-align:left}
#sinuca .sn-panel li{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:9px 10px;border-radius:6px;background:#1e1e1e;margin-bottom:6px;font-weight:600}
#sinuca .sn-panel li.vago{color:#6a6a6a;border:1px dashed #333;background:none}
#sinuca .sn-panel li small{color:#8a8a8a;font-weight:400;margin-left:6px}
#sinuca .sn-panel .row{display:flex;gap:8px;justify-content:center;flex-wrap:wrap}
#sinuca .sn-wait{color:#8a8a8a;font-size:13px}
#sinuca .sn-win h2{font-size:clamp(30px,5vw,52px);color:#F5B700;animation:snpop .6s}
#sinuca .sn-banner{position:absolute;left:50%;top:30%;transform:translate(-50%,-50%);font:900 clamp(26px,4.6vw,54px)/1.05 Archivo,sans-serif;text-align:center;text-shadow:0 4px 28px #000,0 0 2px #000;pointer-events:none;z-index:4;opacity:0;width:90%}
#sinuca .sn-banner.go{animation:snban 2.2s ease-out}
@keyframes snban{0%{opacity:0;transform:translate(-50%,-50%) scale(.55)}12%{opacity:1;transform:translate(-50%,-50%) scale(1.08)}22%{transform:translate(-50%,-50%) scale(1)}80%{opacity:1}100%{opacity:0;transform:translate(-50%,-62%)}}
#sinuca .sn-flash{position:absolute;inset:0;pointer-events:none;z-index:2;opacity:0;background:radial-gradient(ellipse at center,transparent 35%,#e5484dcc 130%)}
#sinuca .sn-flash.go{animation:snfl .8s ease-out}
@keyframes snfl{0%{opacity:1}100%{opacity:0}}
#sinuca .sn-stamps{position:absolute;inset:0;pointer-events:none;z-index:4}
#sinuca .sn-stamp{position:absolute;font:900 28px Archivo,sans-serif;letter-spacing:.04em;padding:5px 14px;border:4px solid currentColor;border-radius:8px;background:#0b0b0bcc;white-space:nowrap;animation:snstamp 2.4s ease-out forwards}
@keyframes snstamp{0%{opacity:0;transform:translate(-50%,-50%) rotate(-10deg) scale(2.8)}12%{opacity:1;transform:translate(-50%,-50%) rotate(-10deg) scale(.94)}20%{transform:translate(-50%,-50%) rotate(-10deg) scale(1)}80%{opacity:1}100%{opacity:0;transform:translate(-50%,-50%) rotate(-10deg) scale(1)}}
@keyframes snpop{0%{transform:scale(0)}70%{transform:scale(1.2)}100%{transform:scale(1)}}
@media(max-width:700px){#sinuca .sn-score .nm{max-width:70px}#sinuca .sn-logo small{display:none}#sinuca .sn-help{display:none}}
@media(prefers-reduced-motion:reduce){#sinuca *{animation-duration:.01s!important}}
`;
  document.head.append(s);
}
