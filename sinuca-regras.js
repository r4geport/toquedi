/* Sinuca brasileira: física das bolas e regras oficiais da CBBS (Regras da Sinuca, consolidação de 10/11/2012).
   Física determinística (só + - * / e Math.sqrt): todo mundo simula a mesma tacada e chega no mesmo lugar. */

/* mesa de bar (pano útil 2,00 x 1,00 m), bolas de 52 mm */
export const L = 2.0, W = 1.0, R = 0.026;
export const ZB = L / 2 - L * 0.2;              /* linha de saída (lado do "D", z positivo) */
export const DR = W * 0.164;                     /* raio do semicírculo "D" */
/* marcas: cor amarela à direita e verde à esquerda de quem olha do lado do "D";
   vermelha na linha transversal da rosa, entre ela e a tabela lateral superior direita (art. 1º, 11.a) */
export const SPOTS = { 1: [W / 4, -L / 4], 2: [DR, ZB], 3: [-DR, ZB], 4: [0, ZB], 5: [0, 0], 6: [0, -L / 4], 7: [0, -L / 2 + 0.0908 * L] };
export const NEUTRAL = [0, ZB + DR];             /* ponto neutro: arco do "D" na linha longitudinal (art. 1º, 11.b) */
export const NAMES = { 0: 'branca', 1: 'vermelha', 2: 'amarela', 3: 'verde', 4: 'marrom', 5: 'azul', 6: 'rosa', 7: 'preta' };
export const COLORS = { 0: '#efeadb', 1: '#b3161b', 2: '#f0bd00', 3: '#17773a', 4: '#5e3218', 5: '#1b45a8', 6: '#ee8aa9', 7: '#121212' };
const CORNER_M = 0.066, MID_M = 0.058;           /* meia abertura das caçapas */
export const POCKETS = [[-W / 2 - .014, -L / 2 - .014], [W / 2 + .014, -L / 2 - .014], [-W / 2 - .024, 0], [W / 2 + .024, 0], [-W / 2 - .014, L / 2 + .014], [W / 2 + .014, L / 2 + .014]];
const POCKET_R = [.058, .058, .052, .052, .058, .058];
const JAWS = [];
for (const sx of [-1, 1]) for (const sz of [-1, 1]){ JAWS.push([sx * W / 2, sz * (L / 2 - CORNER_M)], [sx * (W / 2 - CORNER_M), sz * L / 2]); }
for (const sx of [-1, 1]) for (const sz of [-1, 1]) JAWS.push([sx * W / 2, sz * MID_M]);
const MU = 0.3, E_BALL = 0.95, E_RAIL = 0.72, DT = 1 / 600, VMAX = 5.6;

export const FPS = 150;
export const powerToSpeed = p => 0.18 + VMAX * Math.pow(Math.min(1, Math.max(0, p)), 1.35);

/* roda a tacada até tudo parar; devolve quadros a 60 por segundo, eventos de som e o resultado */
export function simulate(balls0, shot){
  const b = [];
  for (let id = 0; id < 8; id++){ const s = balls0.find(x => x.id === id); b.push({ id, x: s ? s.x : 0, z: s ? s.z : 0, vx: 0, vz: 0, on: !!(s && s.on) }); }
  const cue = b[0];
  if (shot.cue){ cue.x = shot.cue[0]; cue.z = shot.cue[1]; cue.on = true; }
  const v0 = shot.s ?? powerToSpeed(shot.p);   /* o anfitrião manda a velocidade pronta: Math.pow pode variar entre navegadores */
  const ax = shot.a[0], az = shot.a[1];
  cue.vx = ax * v0; cue.vz = az * v0;
  let spinY = shot.sp[1], spinX = shot.sp[0], cueTravel = 0, firstHit = 0, cushions = 0;
  const frames = [], events = [], pots = [];
  const snap = () => { const f = new Array(24); for (let i = 0; i < 8; i++){ f[i * 3] = b[i].x; f[i * 3 + 1] = b[i].z; f[i * 3 + 2] = b[i].on ? 1 : 0; } frames.push(f); };
  snap();
  let step = 0;
  for (; step < 600 * 30; step++){
    let moving = false;
    for (const p of b){
      if (!p.on) continue;
      const sp2 = p.vx * p.vx + p.vz * p.vz; if (sp2 === 0) continue;
      moving = true;
      const sp = Math.sqrt(sp2), ns = sp - MU * DT;
      if (ns <= 0.003){ p.vx = 0; p.vz = 0; continue; }
      const k = ns / sp; p.vx *= k; p.vz *= k;
      p.x += p.vx * DT; p.z += p.vz * DT;
      if (p.id === 0) cueTravel += ns * DT;
    }
    if (!moving) break;
    const t = step * DT;
    /* bola com bola */
    for (let i = 0; i < 8; i++){
      const p = b[i]; if (!p.on) continue;
      for (let j = i + 1; j < 8; j++){
        const q = b[j]; if (!q.on) continue;
        const dx = q.x - p.x, dz = q.z - p.z, d2 = dx * dx + dz * dz;
        if (d2 >= 4 * R * R || d2 === 0) continue;
        const d = Math.sqrt(d2), nx = dx / d, nz = dz / d;
        const rv = (p.vx - q.vx) * nx + (p.vz - q.vz) * nz;
        if (rv > 0){
          const before = p.id === 0 ? Math.sqrt(p.vx * p.vx + p.vz * p.vz) : 0;
          const jmp = rv * (1 + E_BALL) / 2;
          p.vx -= jmp * nx; p.vz -= jmp * nz; q.vx += jmp * nx; q.vz += jmp * nz;
          events.push([t, 'bola', rv]);
          if ((p.id === 0 || q.id === 0) && !firstHit){
            firstHit = p.id === 0 ? q.id : p.id;
            /* efeito alto/baixo: a branca segue ou volta depois do primeiro toque */
            const keep = 1 - cueTravel / 2.6;
            if (keep > 0 && spinY !== 0){ const c = p.id === 0 ? p : q, add = spinY * 0.62 * keep * (p.id === 0 ? before : Math.sqrt(c.vx * c.vx + c.vz * c.vz) + rv); c.vx += ax * add; c.vz += az * add; }
            spinY = 0;
          }
        }
        const o = (2 * R - d) / 2 + 1e-6; p.x -= nx * o; p.z -= nz * o; q.x += nx * o; q.z += nz * o;
      }
    }
    /* tabelas, bicos e caçapas */
    for (const p of b){
      if (!p.on) continue;
      const inCornerX = Math.abs(p.z) > L / 2 - CORNER_M, inMid = Math.abs(p.z) < MID_M, inCornerZ = Math.abs(p.x) > W / 2 - CORNER_M;
      if (Math.abs(p.x) > W / 2 - R && !inCornerX && !inMid && p.x * p.vx > 0){ p.vx = -p.vx * E_RAIL; p.vz *= 0.96; p.x = Math.sign(p.x) * (W / 2 - R); rail(p, 'x', t); }
      if (Math.abs(p.z) > L / 2 - R && !inCornerZ && p.z * p.vz > 0){ p.vz = -p.vz * E_RAIL; p.vx *= 0.96; p.z = Math.sign(p.z) * (L / 2 - R); rail(p, 'z', t); }
      for (const [jx, jz] of JAWS){
        const dx = p.x - jx, dz = p.z - jz, d2 = dx * dx + dz * dz;
        if (d2 < R * R && d2 > 0){ const d = Math.sqrt(d2), nx = dx / d, nz = dz / d, vn = p.vx * nx + p.vz * nz; if (vn < 0){ p.vx -= (1 + E_RAIL) * vn * nx; p.vz -= (1 + E_RAIL) * vn * nz; events.push([t, 'tabela', -vn]); } p.x = jx + nx * R; p.z = jz + nz * R; }
      }
      for (let k = 0; k < 6; k++){
        const dx = p.x - POCKETS[k][0], dz = p.z - POCKETS[k][1];
        if (dx * dx + dz * dz < POCKET_R[k] * POCKET_R[k]){ p.on = false; p.vx = p.vz = 0; p.pocket = k; pots.push(p.id); events.push([t, 'cacapa', 1]); break; }
      }
      /* segurança: nada atravessa a madeira */
      if (p.on && (Math.abs(p.x) > W / 2 + .06 || Math.abs(p.z) > L / 2 + .06)){ p.on = false; p.vx = p.vz = 0; pots.push(p.id); events.push([t, 'cacapa', 1]); }
    }
    if (step % 4 === 3) snap();   /* 150 quadros por segundo: em tacada forte a branca não "atravessa" a outra no desenho */
  }
  snap();
  function rail(p, axis, t){
    cushions++; events.push([t, 'tabela', Math.sqrt(p.vx * p.vx + p.vz * p.vz)]);
    /* efeito lateral muda o ângulo na tabela */
    if (p.id === 0 && spinX !== 0){ const s = Math.sqrt(p.vx * p.vx + p.vz * p.vz) * spinX * 0.28; if (axis === 'x') p.vz += s * Math.sign(p.x); else p.vx -= s * Math.sign(p.z); spinX *= 0.5; }
  }
  return { frames, events, pots, first: firstHit, final: b.map(p => ({ id: p.id, x: p.x, z: p.z, on: p.on, pocket: p.pocket })) };
}

/* ---------- regras ---------- */
export const daVez = balls => { const ids = balls.filter(b => b.id > 0 && b.on).map(b => b.id); return ids.length ? Math.min(...ids) : 0; };
export const rack = () => [{ id: 0, x: 0, z: ZB + DR * 0.5, on: false }, ...[1, 2, 3, 4, 5, 6, 7].map(id => ({ id, x: SPOTS[id][0], z: SPOTS[id][1], on: true }))];
export function inD(x, z, balls){
  if (z < ZB || (x * x + (z - ZB) * (z - ZB)) > DR * DR) return false;
  return !balls.some(b => b.id !== 0 && b.on && (b.x - x) ** 2 + (b.z - z) ** 2 < (2 * R + .002) ** 2);
}
/* bola que volta ao jogo: na sua marca; ocupada, na marca livre de bola de maior valor; todas ocupadas, no ponto neutro (art. 6º) */
export function respot(balls, ids){
  for (const id of [...ids].sort((a, b) => b - a)){
    const free = ([x, z]) => !balls.some(o => o.on && o.id !== id && (o.x - x) ** 2 + (o.z - z) ** 2 < (2 * R + .003) ** 2);
    let pos = [SPOTS[id]];
    for (let k = id + 1; k <= 7; k++) pos.push(SPOTS[k]);
    pos.push(NEUTRAL);
    let at = pos.find(free);
    if (!at){ at = [NEUTRAL[0], NEUTRAL[1]]; while (!free(at)) at = [at[0], at[1] + 2 * R + .004]; }
    const b = balls.find(o => o.id === id); b.x = at[0]; b.z = at[1]; b.on = true;
  }
}
/* tipo da jogada conforme a fase da tacada (art. 1º, 6 a 10) */
export function shotType(S, vis){
  const dv = daVez(S.balls);
  if (S.phase === 'livre') return 'livre';
  if (S.phase === 'vez' || vis === dv) return 'vez';
  return 'castigo';
}
export function allowed(S, vis){
  const dv = daVez(S.balls);
  if (!S.balls.find(b => b.id === vis)?.on || vis === 0) return false;
  if (S.saida || S.phase === 'vez') return vis === dv;
  return true;
}
const other = (S, id) => S.players.find(p => p.id !== id)?.id;
const nm = id => NAMES[id];

/* aplica o resultado da tacada (só o anfitrião roda isto) */
export function evaluate(S, shot, res){
  const N = JSON.parse(JSON.stringify(S));
  N.seq++; N.recusa = null; N.last = null;
  const me = S.turn, opp = other(S, me), vis = shot.v, type = shotType(S, vis);
  N.balls = res.final.map(b => ({ id: b.id, x: b.x, z: b.z, on: b.on }));
  const pots = res.pots, potW = pots.includes(0), objPots = pots.filter(id => id !== 0), visPot = pots.includes(vis);
  let foul = null;
  if (potW) foul = 'Suicidou a branca';
  else if (!res.first) foul = 'Não tocou em nenhuma bola';
  else if (res.first !== vis) foul = `Tocou primeiro na ${nm(res.first)}, e a visada era a ${nm(vis)}`;
  else if (objPots.some(id => id !== vis)) foul = `Encaçapou a ${nm(objPots.find(id => id !== vis))}, que não era a visada`;
  else if (objPots.length > 1) foul = 'Encaçapou duas bolas na mesma tacada';
  else if (type === 'castigo' && !visPot) foul = `Não converteu a ${nm(vis)}, que estava com castigo`;

  /* saída: repete sem pena se a vermelha cair ou houver falta (art. 2º, 3) */
  if (S.saida && !S.complementar && (foul || visPot)){
    N.balls = S.complementar ? compRack() : rack();
    N.inHand = true; N.saida = true; N.phase = 'vez';
    N.last = { kind: 'saida', text: `Saída repetida: ${foul || 'a ' + nm(vis) + ' caiu na saída'}` };
    return N;
  }
  N.saida = false;
  const sc = id => N.players.find(p => p.id === id);
  if (foul){
    sc(opp).score += 7;                                          /* pena de 7 pontos, creditada ao adversário (art. 7º) */
    respot(N.balls, objPots);                                    /* bolas encaçapadas com falta voltam, inclusive a da vez (art. 1º, 9) */
    N.inHand = potW;
    N.turn = opp; N.phase = 'abre';
    N.recusa = { by: opp };                                       /* pode jogar ou passar a jogada ao penalizado (art. 4º) */
    N.last = { kind: 'falta', text: `Falta: ${foul}. +7 para ${sc(opp).name}`, who: me };
  } else if (visPot){
    sc(me).score += vis;
    if (type === 'vez'){ N.phase = 'livre'; N.last = { kind: 'ponto', text: `${sc(me).name} converteu a da vez (${nm(vis)}, ${vis}). Pode jogar uma colorida livre`, ball: vis, who: me }; }
    else {
      respot(N.balls, [vis]);
      N.phase = type === 'livre' ? 'abre' : 'vez';
      N.last = { kind: 'ponto', text: type === 'livre' ? `${sc(me).name} converteu a ${nm(vis)} (${vis}). Pode arriscar outra colorida com castigo ou jogar a da vez` : `${sc(me).name} converteu a ${nm(vis)} com castigo (${vis}). Agora é a da vez`, ball: vis, who: me };
    }
    N.inHand = false;
  } else {
    N.turn = opp; N.phase = 'abre'; N.inHand = false;
    const colorida = vis !== daVez(S.balls);
    if (colorida && type === 'livre') N.recusa = { by: opp };    /* jogou colorida sem encaçapar: cabe recusa (art. 4º, 1.b) */
    N.last = { kind: 'erro', text: `${sc(me).name} errou a ${nm(vis)}. Vez de ${sc(opp).name}`, who: me };
  }
  endCheck(N);
  return N;
}
const compRack = () => [{ id: 0, x: 0, z: ZB + DR * .5, on: false }, ...[1, 2, 3, 4, 5, 6].map(id => ({ id, x: 0, z: 0, on: false })), { id: 7, x: SPOTS[7][0], z: SPOTS[7][1], on: true }];
/* encerramento da partida (art. 9º) */
function endCheck(N){
  const left = N.balls.filter(b => b.id > 0 && b.on).map(b => b.id), dv = left.length ? Math.min(...left) : 0;
  const [a, b] = N.players, diff = Math.abs(a.score - b.score), lead = a.score > b.score ? a : b.score > a.score ? b : null;
  let end = false;
  if (!left.length) end = true;
  else if (dv === 7 && diff > 7) end = true;
  else if (dv === 6 && diff > 27) end = true;
  else if (dv === 5 && diff > 46) end = true;
  else if (N.complementar && diff > 0) end = true;      /* na complementar, o primeiro ponto (ou pena) decide */
  if (!end) return;
  if (!lead){
    /* empate: partida complementar só com a preta, branca na mão, saída por sorteio (art. 9º, 4) */
    N.balls = compRack(); N.complementar = true; N.saida = true; N.inHand = true; N.phase = 'vez'; N.recusa = null;
    N.turn = N.players[Math.random() < .5 ? 0 : 1].id;
    N.last = { kind: 'empate', text: 'Empate! Partida complementar só com a preta' };
    return;
  }
  N.over = true; N.winner = lead.id; lead.wins++;
  N.last = { kind: 'fim', text: `${lead.name} venceu a partida`, who: lead.id };
}
export function newMatch(players, breaker){
  return { seq: 1, players: players.map(p => ({ id: p.id, name: p.name, bot: !!p.bot, score: 0, wins: p.wins || 0 })), balls: rack(), turn: breaker, breaker,
    phase: 'vez', saida: true, inHand: true, recusa: null, over: false, winner: null, complementar: false, last: { kind: 'inicio', text: 'Nova partida' } };
}

/* ---------- bot: procura a melhor caçapa para a bola visada ---------- */
export function botPlan(S, rnd = Math.random){
  const dv = daVez(S.balls), on = S.balls.filter(b => b.on && b.id > 0);
  let cands = [dv];
  if (S.phase === 'livre') cands = on.map(b => b.id).sort((a, b) => b - a);
  const tryFrom = (cx, cz) => {
    let best = null;
    for (const vis of cands){
      const T = S.balls.find(b => b.id === vis);
      for (let k = 0; k < 6; k++){
        const [px, pz] = POCKETS[k];
        let dx = px - T.x, dz = pz - T.z; const d2 = Math.sqrt(dx * dx + dz * dz); dx /= d2; dz /= d2;
        const gx = T.x - dx * 2 * R, gz = T.z - dz * 2 * R;
        let ax = gx - cx, az = gz - cz; const d1 = Math.sqrt(ax * ax + az * az); if (d1 < .01) continue; ax /= d1; az /= d1;
        const cut = ax * dx + az * dz; if (cut < 0.25) continue;
        if (!clear(S.balls, cx, cz, gx, gz, [0, vis]) || !clear(S.balls, T.x, T.z, px, pz, [0, vis])) continue;
        const score = cut * cut / (d1 + d2 * 1.4) + (S.phase === 'livre' ? vis * 0.02 : 0);
        if (!best || score > best.score){
          const vt = Math.sqrt(2 * MU * (d2 + .12)) / Math.max(cut, .3), vc = Math.sqrt(vt * vt + 2 * MU * d1) * 1.12;
          best = { score, vis, ax, az, v: vc };
        }
      }
    }
    return best;
  };
  let cue = null, cx, cz;
  const W0 = S.balls.find(b => b.id === 0);
  if (S.inHand){
    let best = null;
    for (let i = 0; i < 24; i++){
      const a = Math.PI * (i / 23), r = DR * (0.3 + 0.65 * ((i * 7) % 5) / 4), x = Math.cos(a) * r, z = ZB + Math.sin(a) * r * 0.98;
      if (!inD(x, z, S.balls)) continue;
      const p = tryFrom(x, z); if (p && (!best || p.score > best.p.score)) best = { p, x, z };
    }
    cx = best ? best.x : 0; cz = best ? best.z : ZB + DR * .5; cue = [cx, cz];
  } else { cx = W0.x; cz = W0.z; }
  let plan = tryFrom(cx, cz);
  if (!plan){
    /* sem caçapa limpa: toca na da vez de leve, de frente */
    const T = S.balls.find(b => b.id === dv); let ax = T.x - cx, az = T.z - cz; const d = Math.sqrt(ax * ax + az * az); ax /= d; az /= d;
    plan = { vis: dv, ax, az, v: Math.sqrt(2 * MU * (d + .5)) };
  }
  /* erro humano: um pouquinho de tremida na mira e na força */
  const err = (rnd() - .5) * 0.022, c = Math.cos(err), s = Math.sin(err);
  const ax = plan.ax * c - plan.az * s, az = plan.ax * s + plan.az * c;
  let p = 0; for (let i = 0; i < 40; i++){ if (powerToSpeed(i / 40) >= plan.v) break; p = (i + 1) / 40; }
  p = Math.min(1, p * (0.95 + rnd() * .12));
  return { cue, a: [ax, az], p, sp: [0, (rnd() - .5) * .3], v: plan.vis };
}
function clear(balls, x1, z1, x2, z2, skip){
  const dx = x2 - x1, dz = z2 - z1, l2 = dx * dx + dz * dz;
  return !balls.some(b => {
    if (!b.on || skip.includes(b.id)) return false;
    const t = Math.max(0, Math.min(1, ((b.x - x1) * dx + (b.z - z1) * dz) / l2)), px = x1 + dx * t - b.x, pz = z1 + dz * t - b.z;
    return px * px + pz * pz < (2 * R) * (2 * R);
  });
}
