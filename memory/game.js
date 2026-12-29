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
function describe(p, conv) {
  if (p.type==='cmd' && p.mult) {
    let t = `${REF_NAMES[conv && p.ref==='atk' ? conv.to : p.ref]}${conv && p.ref==='atk' && conv.toMul ? `×${conv.toMul}` : ''}×${Number.isInteger(p.mult)?p.mult.toFixed(1):p.mult}${p.times?`×${p.times}回`:''}／命中${p.hit}%／${p.attr==='calc'?'演算':'攻撃'}属性`;
    if (p.ramp) t+=`／使うたび威力+${p.ramp*100}%`;
    for (const [k,v] of Object.entries(p.down||{})) t+=`／相手の${STAT_NAMES[k]}-${v*100}%`;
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
  s.active=next; if (s.freeId===id) s.freeId=null; else s.fresh.push(id); return null;
}
function deactivate(s,id) {
  if (!has(s,id)) return '有効ではない';
  const free = s.fresh.includes(id) || P[id].type==='cmd', swap = !free && !s.freeId; // swap: 戦闘ごとに1回だけの無料解除
  if (!free && !swap && s.tickets < 1) return '解除権がない';
  const next=s.active.filter(x=>x!==id), why=problem(s,next); if (why) return why;
  s.active=next; if (free) s.fresh=s.fresh.filter(x=>x!==id); else if (swap) s.freeId=id; else s.tickets--;
  return null;
}
const isBoss = s => s.stage === AREAS[s.area].fights;
const isElite = s => !isBoss(s) && s.eliteAt?.[s.area] === s.stage;
function flee(s) { if (isElite(s)) s.eliteAt[s.area] = -1; }
const totalFights = AREAS.reduce((n,a)=>n+a.fights+1,0);
const fightNo = s => AREAS.slice(0,s.area).reduce((n,a)=>n+a.fights+1,0) + s.stage;
// 道中の敵は周ごとに抽選して保存する（再読み込みで変わらない）
function enemyOf(s, rng = Math.random) {
  if (!s.route) s.route = AREAS.map(a => {
    const rest = a.enemies.map((_,i)=>i), out = [];
    while (out.length < a.fights && rest.length) out.push(rest.splice(Math.floor(rng()*rest.length),1)[0]);
    return out;
  });
  s.eliteAt ||= AREAS.map(a => rng()<0.6 ? Math.floor(rng()*a.fights) : -1);
  const a = AREAS[s.area];
  if (isElite(s)) return a.elite;
  return isBoss(s) ? a.boss : a.enemies[s.route[s.area][s.stage] % a.enemies.length];
}

// 報酬の出現順は全スキルから自動で作る
const hash = t => [...t].reduce((h,c)=>(h*131+c.charCodeAt(0))%1000003,7);
const REWARD_ORDER = Object.keys(P).filter(id=>!START_SKILLS.includes(id) && !P[id].boss).sort((a,b)=>hash(a)-hash(b));
function makeOffer(s) {
  const i = fightNo(s) * 7 % REWARD_ORDER.length;
  return [...REWARD_ORDER.slice(i), ...REWARD_ORDER.slice(0,i)].filter(id=>!s.owned.includes(id)).slice(0,3);
}

function startBattle(s, rng = Math.random) {
  const e = { ...enemyOf(s, rng) }, me = battleStats(s);
  s.fresh = []; s.freeId = null;
  const b = { elite:isElite(s), used1:{}, rng, me, hp:me.hp, e, ehp:e.hp, turn:0, log:[], over:null, eIdx:0, guard:false, eguard:false,
    focus:false, guardRate:fxOf(s,'guarded').reduce((n,f)=>n*(f.delayMul||1),1), poisoned:false, mePoison:0, cd:{}, used:{}, attacked:false, delayMul:1,
    av:{ me:me.delay, enemy:e.delay }, barrier:0, ticks:[], build:[...s.active], used2:{} };
  b.revive = () => adapt(s,b);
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
// 蘇生: 初期値からの伸びを容量あたりの量で割って比べ、一番伸びた能力に対応する
function adapt(s,b) {
  const e = { ...b.e.next }, me = b.me;
  const score = { atk:(me.atk-BASE.atk)/1.7, def:(me.def-BASE.def)/1.7, calc:(me.calc-BASE.calc)/3, speed:(BASE.delay-me.delay)/3.3, hp:(me.hp-BASE.hp)/9 };
  const [top,v] = Object.entries(score).sort((a,z)=>z[1]-a[1])[0];
  const add = w => { e.ai = [e.ai[0], { use:w }]; };
  let text = '標準';
  if (v > 0) {
    if (top==='atk') { e.def += 18; text='攻撃型（防御を強化）'; }
    if (top==='def') { add({poison:35,hit:30,double:20,wait:15}); text='防御型（毒を使用）'; }
    if (top==='calc') { e.calc = 34; add({cannon:45,hit:25,wait:30}); text='演算型（演算を強化）'; }
    if (top==='speed') { e.delay = Math.max(50, Math.min(e.delay, me.delay)); text='速度型（加速）'; }
    if (top==='hp') { e.atk = Math.round(e.atk*1.35); text='耐久型（攻撃を強化）'; }
  }
  b.e = e; b.ehp = e.hp; b.av.enemy = e.delay; b.poisoned = false; b.barrier = 0; b.efocus = 0; b.eprev = null; b.eguard = false;
  b.log.push(`再起動。${text}と解析し、${e.name}になった。`);
}
function refValue(s,b,ref) {
  const conv = parts(s.active).find(p=>p.type==='conv');
  return conv && ref==='atk' ? b.me[conv.to]*(conv.toMul||1) : b.me[ref];
}
function deal(s,b,ref,mult,pierce,attr) {
  if (b.ehp <= 0) return 0;
  let d = refValue(s,b,ref) * mult * (pierce ? 1 : 20/(20 + (attr==='calc' ? b.e.calc : b.e.def*(1-(b.eexposed||0)))*(b.eguard?2.5:1)));
  for (const f of fxOf(s,'deal')) if (met(f,s,b)) d *= f.mul;
  d = Math.max(1, Math.round(d));
  if (b.barrier > 0) { b.barrier--; b.log.push('障壁に防がれた。'); return 0; }
  b.ehp -= d;
  if (b.e.peel) { b.e.def = Math.round(b.e.def*b.e.peel); b.log.push(`装甲がはがれた（防御${b.e.def}）。`); }
  return d;
}
function hurt(s,b,raw,attr) {
  if (b.myBarrier > 0) { b.myBarrier--; b.log.push('障壁で防いだ。'); return 0; }
  let d = raw * 20/(20 + (attr==='calc' ? b.me.calc : b.me.def*(1-(b.exposed||0))));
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
  if (b.ehp <= 0 && b.e.next) { b.revive(); return checkEnd(b); }
  if (b.ehp <= 0) { b.over='win'; b.log.push(`${b.e.name}を倒した！`); }
  else if (b.hp <= 0) { b.over='lose'; b.log.push('力尽きた……'); }
  return !!b.over;
}
function startMyTurn(s,b) {
  b.turn++; b.guard=false; b.exposed=0;
  if (b.turn > 80) { b.over='lose'; b.log.push('80回行動した。時間切れ。'); return; }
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
    for (const f of fxOf(s,'guarded')) if (f.focus) b.focus=Math.max(b.focus||0,2.2);
  } else if (p.focus) { b.focus=p.focus; b.exposed=p.exposed||0; b.log.push(`${p.name}。力を溜めた。`); }
  else if (p.haste) { b.me.delay=Math.max(RULES.minDelay,Math.round(b.me.delay*p.haste)); b.log.push('加速した。'); }
  else if (p.barrier) { b.myBarrier=p.barrier; b.log.push('障壁を張った。'); }
  else if (p.heal) heal(s,b,p.heal);
  else {
    let mult = p.mult * (b.focus||1) * (1+(p.ramp||0)*(b.used2[p.id]-1)); b.focus=0;
    const acc = p.hit + fxOf(s,'always').reduce((n,f)=>n+(f.acc||0),0) + parts(s.active).reduce((n,x)=>n+(x.acc||0),0);
    let total=0, hits=0;
    for (let i=0;i<(p.times||1);i++) if (b.rng()*100 < acc) { total+=deal(s,b,p.ref,mult,p.pierce,p.attr); hits++; }
    b.attacked = true;
    if (!hits) b.log.push(`${p.name}は外れた。`);
    else {
      b.log.push(`${p.name}！ ${total}ダメージ${p.times?`（${hits}回命中）`:''}。`);
      if (p.drain) heal(s,b,total*p.drain/b.me.hp);
      for (const f of fxOf(s,'landed')) if (met(f,s,b)) heal(s,b,f.heal);
      if (p.poison) b.poisoned=true;
      for (const [k,v] of Object.entries(p.down||{})) { b.e[k]=Math.round(b.e[k]*(1-v)); b.log.push(`${b.e.name}の${STAT_NAMES[k]}が下がった（${b.e[k]}）。`); }
    }
    if (p.defDown) { b.me.def=Math.round(b.me.def*(1-p.defDown)); b.log.push(`防御が下がった（${b.me.def}）。`); }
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
  wait:(s,b)=>{ b.efocus=2.2; },
  skill:(s,b,m)=>{
    const p=P[m.id];
    if (p.focus) { b.efocus=p.focus; b.eexposed=p.exposed||0; return; }
    if (p.haste) { b.e.delay=Math.round(b.e.delay*0.6); return; }
    let got=0; const n=p.times||1, mult=p.mult*(b.efocus||1); b.efocus=0;
    for (let i=0;i<n;i++) got+=hurt(s,b,(p.ref==='calc'?b.e.calc:b.e.atk)*mult,p.attr);
    if (p.defDown) { b.e.def=Math.round(b.e.def*(1-p.defDown)); b.log.push(`${b.e.name}の防御が下がった（${b.e.def}）。`); }
    return {got, strikes:n};
  },
};
function nextMove(b) {
  const e=b.e;
  if (!e.ai) return e.moves[b.eIdx++ % e.moves.length];
  const r = e.ai.find((r,i) => {
    const c=r.if||{};
    if (r.once && b.used1[e.name+i]) return false;
    const ok = !(b.ehp > e.hp*c.hpBelow) && !(b.ehp < e.hp*c.hpAbove) && (!c.prev || b.eprev===c.prev);
    if (ok && r.once) b.used1[e.name+i]=true;
    return ok;
  });
  if (typeof r.use==='string') return r.use;
  const list=Object.entries(r.use); let x=b.rng()*list.reduce((n,[,w])=>n+w,0);
  return (list.find(([,w])=>(x-=w)<0)||list[0])[0];
}
function enemyTurn(s,b) {
  b.eguard=false; b.eexposed=0;
  if (b.poisoned) {
    const form=b.e;
    const mul = Math.max(1, ...fxOf(s,'always').map(f=>f.poisonMul||1));
    const d=Math.round(b.e.hp*0.07*mul*(b.e.poison??1)); b.ehp-=d; b.log.push(`毒が${d}ダメージ。`);
    if (checkEnd(b) || b.e!==form) return;
  }
  const id = nextMove(b), m = { ...M[id], id, name:M[id].name||P[id].name };
  b.eprev = id;
  const boost = ['hit','multi','drain','poison'].includes(m.kind) && b.efocus;
  if (boost && m.id!=='heavy') m.v *= b.efocus;
  if (boost) b.efocus = 0;
  const form = b.e;
  const { got=0, strikes=0 } = ENEMY_MOVES[m.kind](s,b,m) || {};
  b.log.push(`${b.e.name}：${m.name}${got?`（${got}ダメージ）`:''}`);
  if (checkEnd(b) || b.e!==form || !strikes) return;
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
  if (b.elite || isBoss(s)) s.tickets++;
  if (isBoss(s)) {
    const key = 'boss'+s.area;
    if (!s.beaten.includes(key)) { s.beaten.push(key); for (const [k,v] of Object.entries(AREAS[s.area].bonus)) s.perm[k]=(s.perm[k]||0)+v; }
    const got = AREAS[s.area].boss.reward.filter(id=>!s.owned.includes(id));
    if (s.area === AREAS.length-1) { s.owned.push(...got); s.phase='clear'; return; }
    if (got.length) { s.offer=got; s.phase='reward'; return; }
  }
  s.offer = makeOffer(s); s.phase='reward';
}
function takeReward(s,id) {
  const last = s.history?.at(-1);
  if (last) { last.offer = s.offer; last.picked = id || 'なし'; }
  if (id) s.owned.push(id);
  s.offer=null; s.phase='prep';
  if (isBoss(s)) { s.stage=0; s.area++; } else s.stage++;
}
function restart(s) {
  Object.assign(s, { active:[], fresh:[], tickets:0, wins:0, area:0, stage:0, route:null, eliteAt:null, freeId:null, offer:null, phase:'prep', run:s.run+1 });
}
if (typeof module !== 'undefined') module.exports = { ...require('./data.js'), P, REWARD_ORDER, totalFights, fightNo, isBoss, capBase, capMax, capUsed, stats, battleStats, nextValue, problem, newState, activate, deactivate, enemyOf, startBattle, act, canUse, flee, isElite, finishBattle, takeReward, restart, describe };
