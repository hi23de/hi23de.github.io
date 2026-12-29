// ルール（画面に依存しない）。中身は data.js
if (typeof module !== 'undefined') Object.assign(globalThis, require('./data.js'));
const P = SKILLS;
for (const id in P) P[id].id = id;

const has = (s,id) => s.active.includes(id);
const parts = act => act.map(id=>P[id]);
const fxOf = (s,when) => parts(s.active).flatMap(p=>p.fx||[]).filter(f=>f.when===when);
const COND = {
  hpBelow:(s,b,v)=>b && b.hp <= b.me.hp*v,
  hpAbove:(s,b,v)=>b && b.hp >= b.me.hp*v,
  enemyPoisoned:(s,b)=>b && b.poisoned,
  firstAttack:(s,b)=>b && !b.attacked,
  guarding:(s,b)=>b && b.guard,
  maxCommands:(s,b,v,act)=>parts(act).filter(p=>p.type==='cmd').length <= v,
};
const met = (f,s,b,act=s.active) => Object.entries(f.if||{}).every(([k,v])=>COND[k](s,b,v,act));

const capBase = s => RULES.capStart + RULES.capPerWin * s.wins;
const capMax = (s, act = s.active) => capBase(s) + parts(act).reduce((n,p)=>n+(p.cap||0),0);
const capUsed = (s, act = s.active) => parts(act).reduce((n,p)=>n+p.cost,0);
function stats(s, act = s.active) {
  const t = { ...BASE };
  for (const k in s.perm) t[k] += s.perm[k];
  for (const p of parts(act)) for (const k in p.mod||{}) t[k] += p.mod[k];
  for (const p of parts(act)) {
    for (const k in p.mul||{}) t[k] *= p.mul[k];
    if (p.weak) for (const k of ['atk','def','calc']) t[k] *= 1 - p.weak;
  }
  return finishStats(t);
}
// 戦闘中の能力値。パッシブの stats 効果（add / mul）はここにだけ乗る
function battleStats(s, act = s.active) {
  const t = stats(s, act);
  const fx = parts(act).flatMap(p=>p.fx||[]).filter(f=>f.when==='stats' && met(f,s,null,act));
  for (const f of fx) for (const k in f.add||{}) t[k] += f.add[k];
  for (const f of fx) for (const k in f.mul||{}) t[k] *= f.mul[k];
  return finishStats(t);
}
function finishStats(t) {
  for (const k in BASE) t[k] = Math.round(t[k]);
  t.hp = Math.max(1,t.hp); t.delay = Math.max(RULES.minDelay,t.delay);
  t.speed = Math.max(0, RULES.speedFrom - t.delay);
  return t;
}
const reqText = req => Object.entries(req).map(([k,v])=>STAT_NAMES[k]+v+(k==='delay'?'以下':'以上')).join('・');
function reqOk(s, id, act) {
  const req = P[id].req; if (!req) return true;
  const t = stats(s, act.filter(x=>x!==id)); // そのスキル自身を除いた能力値で判定
  return Object.entries(req).every(([k,v]) => k==='delay' ? t[k] <= v : t[k] >= v);
}
function problem(s, act) {
  if (capUsed(s,act) > capMax(s,act)) return '容量が足りない';
  if (act.filter(id=>P[id].type==='conv').length > 1) return '参照変更は1つだけ';
  const bad = act.find(id=>!reqOk(s,id,act));
  return bad ? `「${P[bad].name}」の条件（${reqText(P[bad].req)}）を満たせない` : null;
}
// 表示用の説明。desc がなければデータから作る
function describe(p) {
  if (p.type==='cmd' && p.mult) {
    let t = `${REF_NAMES[p.ref]}×${Number.isInteger(p.mult)?p.mult.toFixed(1):p.mult}${p.times?`×${p.times}回`:''}／命中${p.hit}%`;
    if (p.pierce) t+='／防御無視';
    if (p.drain) t+=`／与ダメの${p.drain*100}%回復`;
    if (p.poison) t+='／毒を与える';
    if (p.recoil) t+=`／反動で最大HPの${Math.round(p.recoil*100)}%`;
    return t;
  }
  if (p.desc) return p.desc;
  return Object.entries(p.mod).map(([k,v])=>STAT_NAMES[k]+(v>0?'+':'')+v).join('／');
}

function newState() {
  return { ver:3, history:[], owned:[...START_SKILLS], active:[], fresh:[], tickets:0, wins:0, area:0, stage:0,
           perm:{}, beaten:[], route:null, run:1, phase:'prep', offer:null };
}
function activate(s,id) {
  if (has(s,id) || !s.owned.includes(id)) return '有効化できない';
  const next=[...s.active,id], why=problem(s,next); if (why) return why;
  s.active=next; s.fresh.push(id); return null;
}
function deactivate(s,id) {
  if (!has(s,id)) return '有効ではない';
  const free = s.fresh.includes(id);
  if (!free && s.tickets < 1) return '解除権がない';
  const next=s.active.filter(x=>x!==id), why=problem(s,next); if (why) return why;
  s.active=next; if (free) s.fresh=s.fresh.filter(x=>x!==id); else s.tickets--;
  return null;
}
const isBoss = s => s.stage === AREAS[s.area].fights;
const totalFights = AREAS.reduce((n,a)=>n+a.fights+1,0);
const fightNo = s => AREAS.slice(0,s.area).reduce((n,a)=>n+a.fights+1,0) + s.stage;
// 道中の敵は周ごとに抽選して保存する（再読み込みで変わらない）
function enemyOf(s, rng = Math.random) {
  if (!s.route) s.route = AREAS.map(a => {
    const rest = a.enemies.map((_,i)=>i), out = [];
    while (out.length < a.fights && rest.length) out.push(rest.splice(Math.floor(rng()*rest.length),1)[0]);
    return out;
  });
  const a = AREAS[s.area];
  return isBoss(s) ? a.boss : a.enemies[s.route[s.area][s.stage] % a.enemies.length];
}

// 報酬の出現順は全スキルから自動で作る
const hash = t => [...t].reduce((h,c)=>(h*131+c.charCodeAt(0))%1000003,7);
const REWARD_ORDER = Object.keys(P).filter(id=>!START_SKILLS.includes(id)).sort((a,b)=>hash(a)-hash(b));
function makeOffer(s) {
  const i = fightNo(s) * 7 % REWARD_ORDER.length;
  return [...REWARD_ORDER.slice(i), ...REWARD_ORDER.slice(0,i)].filter(id=>!s.owned.includes(id)).slice(0,3);
}

function startBattle(s, rng = Math.random) {
  const e = enemyOf(s, rng), me = battleStats(s);
  s.fresh = [];
  const b = { rng, me, hp:me.hp, e, ehp:e.hp, turn:0, log:[], over:null, eIdx:0, guard:false, eguard:false,
    focus:false, guardRate:fxOf(s,'guarded').reduce((n,f)=>n*(f.delayMul||1),1), poisoned:false, mePoison:0, cd:{}, used:{}, attacked:false, delayMul:1,
    av:{ me:me.delay, enemy:e.delay }, barrier:0, ticks:[], build:[...s.active], used2:{} };
  b.log.push(`${e.name}との戦闘開始。`);
  advance(s,b);
  return b;
}
// 行動値を同時に減らし、0になった側が動く。自分の番が来たら止まる
function advance(s,b) {
  while (!checkEnd(b)) {
    const meNext = b.av.me <= b.av.enemy, t = meNext ? b.av.me : b.av.enemy;
    b.ticks.push({ me:b.av.me, enemy:b.av.enemy, t, logLen:b.log.length, hp:b.hp, ehp:b.ehp });
    b.av.me -= t; b.av.enemy -= t;
    if (meNext) return startMyTurn(s,b);
    enemyTurn(s,b); b.av.enemy = b.e.delay;
  }
}
const nextValue = (b,p) => Math.round(b.me.delay * (p?p.rate:1) * (p&&p.guard ? b.guardRate : 1));
function refValue(s,b,ref) {
  const conv = parts(s.active).find(p=>p.type==='conv');
  return conv && ref==='atk' ? b.me[conv.to]*(conv.toMul||1) : b.me[ref];
}
function deal(s,b,ref,mult,pierce) {
  let d = refValue(s,b,ref) * mult * (pierce ? 1 : 20/(20 + b.e.def*(b.eguard?2.5:1)));
  for (const f of fxOf(s,'deal')) if (met(f,s,b)) d *= f.mul;
  d = Math.max(1, Math.round(d));
  if (b.barrier > 0) { b.barrier--; b.log.push('障壁に防がれた。'); return 0; }
  b.ehp -= d; return d;
}
function hurt(s,b,raw) {
  let d = raw * 20/(20 + b.me.def);
  for (const p of parts(s.active)) if (p.fragile) d *= 1 + p.fragile;
  for (const f of fxOf(s,'take')) if (met(f,s,b)) d *= f.mul;
  if (b.guard) d *= 1 - Math.max(0.6, ...fxOf(s,'always').map(f=>f.guardCut||0));
  d = Math.max(1, Math.round(d)); b.hp -= d; return d;
}
function heal(s,b,rate) {
  const h = Math.max(0, Math.min(b.me.hp-b.hp, Math.round(b.me.hp*rate)));
  if (!h) return;
  b.hp += h; b.log.push(`HPを${h}回復。`);
  for (const f of fxOf(s,'healed')) { const d=Math.round(h*f.damageEnemy); b.ehp-=d; b.log.push(`回復が反転し${d}ダメージ。`); }
}
function checkEnd(b) {
  if (b.over) return true;
  if (b.ehp <= 0) { b.over='win'; b.log.push(`${b.e.name}を倒した！`); }
  else if (b.hp <= 0) { b.over='lose'; b.log.push('力尽きた……'); }
  return !!b.over;
}
function startMyTurn(s,b) {
  b.turn++; b.guard=false;
  if (b.turn > 60) { b.over='lose'; b.log.push('60回行動した。時間切れ。'); return; }
  if (b.mePoison > 0) { const d=Math.max(1,Math.round(b.me.hp*0.05)); b.hp-=d; b.mePoison--; b.log.push(`毒で${d}ダメージ。`); }
  if (checkEnd(b)) return;
  for (const f of fxOf(s,'turn')) if (met(f,s,b)) heal(s,b,f.heal);
  checkEnd(b);
}
function canUse(b,id) {
  const p=SKILLS[id];
  return !(p.uses && (b.used[id]||0) >= p.uses);
}
function useCommand(s,b,p) {
  if (p.uses) b.used[p.id] = (b.used[p.id]||0) + 1;
  b.used2[p.id] = (b.used2[p.id]||0) + 1;
  if (p.guard) {
    b.guard=true; b.log.push('防御の構え。');
    for (const f of fxOf(s,'guarded')) if (f.focus) b.focus=true;
  } else if (p.focus) { b.focus=true; b.log.push('力を溜めた。'); }
  else if (p.heal) heal(s,b,p.heal);
  else {
    let mult = p.mult * (b.focus?2.2:1); b.focus=false;
    const acc = p.hit + fxOf(s,'always').reduce((n,f)=>n+(f.acc||0),0) + parts(s.active).reduce((n,x)=>n+(x.acc||0),0);
    let total=0, hits=0;
    for (let i=0;i<(p.times||1);i++) if (b.rng()*100 < acc) { total+=deal(s,b,p.ref,mult,p.pierce); hits++; }
    b.attacked = true;
    if (!hits) b.log.push(`${p.name}は外れた。`);
    else {
      b.log.push(`${p.name}！ ${total}ダメージ${p.times?`（${hits}回命中）`:''}。`);
      if (p.drain) heal(s,b,total*p.drain/b.me.hp);
      for (const f of fxOf(s,'landed')) if (met(f,s,b)) heal(s,b,f.heal);
      if (p.poison) b.poisoned=true;
    }
    if (p.recoil) { const d=Math.round(b.me.hp*p.recoil); b.hp-=d; b.log.push(`反動で${d}ダメージ。`); }
  }
}
// id が null なら「何もしない」
function act(s,b,id) {
  if (b.over || (id && (!has(s,id) || !canUse(b,id)))) return;
  b.ticks = [];
  if (id) useCommand(s,b,P[id]); else b.log.push('様子を見た。');
  b.av.me = nextValue(b, P[id]);
  advance(s,b);
}
const ENEMY_MOVES = {
  hit:(s,b,m)=>({got:hurt(s,b,b.e.atk*m.v), strikes:1}),
  multi:(s,b,m)=>{ let got=0; for (let i=0;i<m.n;i++) got+=hurt(s,b,b.e.atk*m.v); return {got, strikes:m.n}; },
  drain:(s,b,m)=>{ const got=hurt(s,b,b.e.atk*m.v); b.ehp=Math.min(b.e.hp,b.ehp+got); return {got, strikes:1}; },
  poison:(s,b,m)=>{ b.mePoison=3; return {got:hurt(s,b,b.e.atk*m.v), strikes:1}; },
  heal:(s,b,m)=>{ const h=Math.round(b.e.hp*m.v*(b.poisoned?0.5:1)); b.ehp=Math.min(b.e.hp, b.ehp+h); if (b.poisoned) b.log.push('毒が再生を鈍らせた。'); },
  barrier:(s,b,m)=>{ b.barrier=m.n; },
  guard:(s,b)=>{ b.eguard=true; },
  wait:()=>{},
};
function enemyTurn(s,b) {
  b.eguard=false;
  if (b.poisoned) {
    const mul = Math.max(1, ...fxOf(s,'always').map(f=>f.poisonMul||1));
    const d=Math.round(b.e.hp*0.07*mul); b.ehp-=d; b.log.push(`毒が${d}ダメージ。`);
    if (checkEnd(b)) return;
  }
  const m = M[b.e.moves[b.eIdx++ % b.e.moves.length]];
  const { got=0, strikes=0 } = ENEMY_MOVES[m.kind](s,b,m) || {};
  b.log.push(`${b.e.name}：${m.name}${got?`（${got}ダメージ）`:''}`);
  if (checkEnd(b) || !strikes) return;
  for (const f of fxOf(s,'struck')) if (met(f,s,b)) for (let i=0;i<strikes;i++) {
    if (f.counter) b.log.push(`反撃！ ${deal(s,b,'atk',f.counter)}ダメージ。`);
    if (f.reflectDef) { const d=Math.round(b.me.def*f.reflectDef); b.ehp-=d; b.log.push(`棘装甲で${d}ダメージ。`); }
  }
  checkEnd(b);
}

function record(s,b) {
  (s.history ||= []).push({ run:s.run, no:fightNo(s)+1, enemy:b.e.name, win:b.over==='win', turns:b.turn,
    build:b.build, used:b.used2, hp:Math.max(0,b.hp), log:b.log.slice(-60) });
  if (s.history.length > 80) s.history.shift();
}
function finishBattle(s,b) {
  record(s,b);
  if (b.over==='lose') return restart(s);
  s.wins++;
  if (isBoss(s)) {
    const key = 'boss'+s.area;
    if (!s.beaten.includes(key)) { s.beaten.push(key); for (const [k,v] of Object.entries(AREAS[s.area].bonus)) s.perm[k]=(s.perm[k]||0)+v; }
    if (s.area === AREAS.length-1) { s.phase='clear'; return; }
  }
  s.offer = makeOffer(s); s.phase='reward';
}
function takeReward(s,id) {
  const last = s.history?.at(-1);
  if (last) { last.offer = s.offer; last.picked = id || '解除権'; }
  if (id) s.owned.push(id); else s.tickets++;
  s.offer=null; s.phase='prep';
  if (isBoss(s)) { s.stage=0; s.area++; } else s.stage++;
}
function restart(s) {
  Object.assign(s, { active:[], fresh:[], tickets:0, wins:0, area:0, stage:0, route:null, offer:null, phase:'prep', run:s.run+1 });
}
if (typeof module !== 'undefined') module.exports = { ...require('./data.js'), P, REWARD_ORDER, totalFights, fightNo, isBoss, capBase, capMax, capUsed, stats, battleStats, nextValue, problem, newState, activate, deactivate, enemyOf, startBattle, act, canUse, finishBattle, takeReward, restart, describe };
