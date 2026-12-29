// 中身のデータ。スキル・敵・区画の追加はこのファイルだけで済む。
const BASE = { hp: 80, atk: 10, def: 6, calc: 6, delay: 100 };
const RULES = { capStart: 12, capPerWin: 2, minDelay: 40, speedFrom: 110 }; // 速度 = 110 - ディレイ
const STAT_NAMES = { hp: 'HP', atk: '攻撃', def: '防御', calc: '演算', delay: 'ディレイ' };
const REF_NAMES = { atk: '攻撃', def: '防御', calc: '演算', speed: '速度', hp: '最大HP' };
const TYPE_NAMES = { cmd: 'コマンド', passive: 'パッシブ', stat: '能力値', conv: '参照変更', mem: '記憶容量' };
const START_SKILLS = ['attack','smash','guard','str1','shell1','spd1','first'];

// cmd  : ref(威力の参照) × mult。attr(属性) が calc なら演算で、省略時は防御で軽減
//        ramp=使うたび威力増 / down=命中で相手の能力を下げる割合
// cmd  : hit=命中 times=回数 rate=使用後のディレイ倍率 uses=回数制限
// stat : mod=加算 mul=乗算（どちらもステータスに反映し、条件判定に使う）
// passive の stats 効果は戦闘中の能力値にだけ反映する
// mem  : cap=増える容量 / weak,acc,fragile,mod=デメリット
// passive: fx に「いつ(when)・条件(if)・効果」を並べる
//   when: stats(能力値) deal(与ダメ) take(被ダメ) turn(手番開始) struck(被弾後) landed(命中後) healed(回復後) guarded(防御後) always
//   if  : hpBelow hpAbove enemyPoisoned maxCommands firstAttack guarding
const SKILLS = {
  attack:{name:'通常攻撃',type:'cmd',cost:1,rate:1.0,ref:'atk',mult:1.0,hit:95},
  smash:{name:'強打',type:'cmd',cost:2,rate:1.3,ref:'atk',mult:1.8,hit:80},
  guard:{name:'防御',type:'cmd',cost:1,rate:0.6,guard:true,desc:'次の自分の手番まで被ダメ-60%'},
  triple:{name:'連撃',type:'cmd',cost:4,rate:1.2,ref:'atk',mult:0.55,hit:90,times:3},
  pierce:{name:'貫通撃',type:'cmd',cost:4,rate:1.2,ref:'atk',mult:1.1,hit:90,pierce:true},
  drain:{name:'吸収撃',type:'cmd',cost:5,rate:1.2,ref:'atk',mult:0.9,hit:90,drain:0.5},
  repair:{name:'応急修復',type:'cmd',cost:3,rate:1.0,heal:0.3,uses:3,desc:'最大HPの30%回復／1戦3回'},
  venom:{name:'毒針',type:'cmd',cost:3,rate:0.9,ref:'atk',mult:0.8,hit:95,poison:true},
  charge:{name:'力溜め',type:'cmd',cost:2,rate:0.8,focus:2.2,desc:'次の攻撃の威力2.2倍'},
  // ボスの技。boss:true は通常報酬に出ない。cost:99999 にすれば敵専用になる
  crush:{name:'砕身撃',type:'cmd',boss:true,cost:4,rate:1.2,ref:'atk',mult:2.1,hit:90,defDown:0.25},
  overcharge:{name:'決死の溜め',type:'cmd',boss:true,cost:3,rate:0.9,focus:3.5,exposed:0.5,desc:'次の攻撃の威力3.5倍／次の手番まで防御半減'},
  flurry:{name:'双剣乱舞',type:'cmd',boss:true,cost:5,rate:1.0,ref:'atk',mult:0.36,hit:90,times:5},
  haste:{name:'加速',type:'cmd',boss:true,cost:3,rate:0.5,haste:0.7,uses:1,desc:'戦闘中ディレイ×0.7／1戦1回'},
  barrier:{name:'障壁',type:'cmd',boss:true,cost:4,rate:0.8,barrier:1,uses:2,desc:'次に受ける1撃を無効／1戦2回'},
  nova:{name:'渾身の一撃',type:'cmd',cost:7,rate:1.8,ref:'atk',mult:3.2,hit:75,req:{atk:24}},
  gale:{name:'疾風斬',type:'cmd',cost:3,rate:0.7,ref:'speed',mult:1.5,hit:95},
  bash:{name:'盾撃',type:'cmd',cost:3,rate:1.1,ref:'def',mult:1.4,hit:90},
  cannon:{name:'演算砲',type:'cmd',cost:4,rate:1.4,ref:'calc',attr:'calc',mult:1.7,hit:85},
  resonance:{name:'共鳴砲',type:'cmd',cost:4,rate:1.1,ref:'calc',attr:'calc',mult:1.1,hit:90,ramp:0.3},
  analyze:{name:'解析弾',type:'cmd',cost:3,rate:0.9,ref:'calc',attr:'calc',mult:0.7,hit:95,down:{def:0.25}},
  jam:{name:'出力妨害',type:'cmd',cost:3,rate:0.9,ref:'atk',mult:0.6,hit:95,down:{atk:0.15}},
  sacrifice:{name:'捨身撃',type:'cmd',cost:3,rate:1.1,ref:'hp',mult:0.3,hit:90,recoil:0.08},

  counter:{name:'反撃機構',type:'passive',cost:5,desc:'攻撃を受けると攻撃×0.5で反撃',fx:[{when:'struck',counter:0.5}]},
  regen:{name:'自己修復',type:'passive',cost:6,desc:'手番開始時にHP5%回復',fx:[{when:'turn',heal:0.05}]},
  first:{name:'先制撃',type:'passive',cost:4,desc:'戦闘で最初の攻撃が1.8倍',fx:[{when:'deal',if:{firstAttack:true},mul:1.8}]},
  toxin:{name:'毒性強化',type:'passive',cost:5,desc:'毒ダメージ2倍',fx:[{when:'always',poisonMul:2}]},
  rage:{name:'背水回路',type:'passive',cost:5,desc:'HP40%以下で与ダメ1.6倍',fx:[{when:'deal',if:{hpBelow:0.4},mul:1.6}]},
  wall:{name:'鉄壁',type:'passive',cost:4,desc:'防御の軽減が80%になる',fx:[{when:'always',guardCut:0.8}]},
  scope:{name:'照準器',type:'passive',cost:4,desc:'命中+15%',fx:[{when:'always',acc:15}]},
  thorn:{name:'棘装甲',type:'passive',cost:5,desc:'防御中に被弾すると防御値ぶんを返す',fx:[{when:'struck',if:{guarding:true},reflectDef:1}]},
  overdrive:{name:'超過駆動',type:'passive',cost:8,desc:'与ダメ1.35倍',req:{delay:80},fx:[{when:'deal',mul:1.35}]},
  fortress:{name:'要塞核',type:'passive',cost:8,desc:'被ダメ-30%',req:{def:22},fx:[{when:'take',mul:0.7}]},
  leech:{name:'吸毒回路',type:'passive',cost:4,desc:'【連鎖】毒状態の敵に命中するとHP6%回復',fx:[{when:'landed',if:{enemyPoisoned:true},heal:0.06}]},
  corrode:{name:'腐食促進',type:'passive',cost:5,desc:'【連鎖】毒状態の敵への与ダメ1.4倍',fx:[{when:'deal',if:{enemyPoisoned:true},mul:1.4}]},
  elite:{name:'少数精鋭',type:'passive',cost:6,desc:'【条件】コマンドが3個以下なら戦闘中の攻撃・防御・演算1.2倍',fx:[{when:'stats',if:{maxCommands:3},mul:{atk:1.2,def:1.2,calc:1.2}}]},
  vigor:{name:'万全回路',type:'passive',cost:4,desc:'【条件】HP80%以上で与ダメ1.3倍',fx:[{when:'deal',if:{hpAbove:0.8},mul:1.3}]},
  invert:{name:'反転治癒',type:'passive',cost:5,desc:'【ルール変更】回復した量を敵にもダメージ',fx:[{when:'healed',damageEnemy:1.5}]},
  stance:{name:'攻防一体',type:'passive',cost:5,desc:'【ルール変更】防御すると力も溜まる',fx:[{when:'guarded',focus:true}]},
  step:{name:'軽業',type:'passive',cost:5,desc:'【ルール変更】防御した後の行動値がさらに0.7倍',fx:[{when:'guarded',delayMul:0.7}]},

  str1:{name:'筋力回路',type:'stat',cost:3,mod:{atk:5}},
  str2:{name:'強化筋力回路',type:'stat',cost:7,mod:{atk:11}},
  shell1:{name:'強固な外殻',type:'stat',cost:3,mod:{def:5}},
  shell2:{name:'重装外殻',type:'stat',cost:5,mod:{def:12,delay:8}},
  spd1:{name:'高速演算装置',type:'stat',cost:3,mod:{delay:-10}},
  spd2:{name:'超高速演算装置',type:'stat',cost:6,mod:{delay:-22}},
  tank:{name:'生体タンク',type:'stat',cost:4,mod:{hp:35}},
  calc1:{name:'演算コア',type:'stat',cost:4,mod:{calc:12}},

  rdef:{name:'反転演算装置',type:'conv',cost:3,to:'def',desc:'「攻撃」参照の技が「防御」を参照する'},
  rspd:{name:'慣性変換器',type:'conv',cost:3,to:'speed',desc:'「攻撃」参照の技が「速度」を参照する'},
  rcalc:{name:'演算出力器',type:'conv',cost:2,to:'calc',toMul:1.2,desc:'「攻撃」参照の技が「演算」×1.2を参照する'},

  mem1:{name:'過負荷メモリ',type:'mem',cost:0,cap:5,weak:0.2,desc:'容量+5／攻撃・防御・演算-20%'},
  mem2:{name:'粗雑メモリ',type:'mem',cost:0,cap:4,acc:-15,desc:'容量+4／命中-15%'},
  mem3:{name:'剥き出しメモリ',type:'mem',cost:0,cap:5,fragile:0.3,desc:'容量+5／被ダメ+30%'},
  mem4:{name:'鈍重メモリ',type:'mem',cost:0,cap:4,mod:{delay:18,hp:-20},desc:'容量+4／ディレイ+18・HP-20'},
};

// 敵の行動。kind の処理は game.js の ENEMY_MOVES にある
const M = {
  hit:{name:'攻撃',kind:'hit',v:1}, heavy:{name:'大技',kind:'hit',v:2.3}, wait:{name:'力を溜めている',kind:'wait'},
  guard:{name:'防御',kind:'guard'}, double:{name:'2連撃',kind:'multi',v:0.65,n:2}, triple:{name:'3連撃',kind:'multi',v:0.5,n:3},
  barrier:{name:'障壁（次の1回の攻撃を無効）',kind:'barrier',n:1},
  charge:{kind:'skill'}, overcharge:{kind:'skill'}, crush:{kind:'skill'}, flurry:{kind:'skill'}, haste:{kind:'skill'}, cannon:{kind:'skill'},
  heal:{name:'再生',kind:'heal',v:0.15}, poison:{name:'毒液',kind:'poison',v:0.6}, drain:{name:'吸収',kind:'drain',v:0.9},
};
// 敵の演算（演算属性への防御）。書いていない敵は 6
const CALC = { 鉄殻虫:2, 城塞兵:4, 装甲獣:5, 重戦車:6, 幻影:22, 増殖核:18, 簒奪者:18, 蚊柱:14, 監視者:20 };
const E = (name,hp,atk,def,delay,moves) => ({name,hp,atk,def,calc:CALC[name]??6,delay,moves:moves.split(' ')});
// fights の回数だけ enemies から重複なしで抽選し、最後に boss と戦う
const AREAS = [
  { name:'第1区画', bonus:{hp:20}, fights:4, enemies:[
    E('訓練機',45,12,4,105,'hit'), E('鉄殻虫',42,11,18,125,'hit hit guard'), E('迅影',44,12,3,75,'double'),
    E('再生粘体',65,13,4,115,'hit hit heal'), E('突撃兵',55,12,6,95,'wait heavy'), E('蚊柱',36,10,2,80,'drain hit') ],
    elite:E('鋼の番兵',70,12,10,100,'hit hit wait heavy'),
    // ai: 上から順に条件を調べ、最初に当てはまった行動。use に {行動:重み} を書くと抽選
    boss:{ ...E('「門番」ガルド',95,11,28,100,''), calc:5, poison:0.8, reward:['crush','overcharge'],
      info:'非常に硬い。溜めの後の「砕身撃」は強烈だが、使うたび防御が下がる。HPが減ると隙の大きい溜めを使う。',
      ai:[{if:{prev:'overcharge'},use:'crush'},{if:{prev:'charge'},use:'crush'},
        {if:{hpBelow:0.4},use:{overcharge:50,hit:50}},{use:{charge:35,hit:45,guard:20}}] } },
  { name:'第2区画', bonus:{atk:4,def:3}, fights:4, enemies:[
    E('毒蠍',95,17,8,95,'poison hit hit'), E('重砲台',105,18,10,130,'wait heavy'), E('吸血蝙蝠',80,14,5,80,'drain hit'),
    E('城塞兵',70,16,28,115,'barrier hit hit guard'), E('双子機',90,13,6,60,'hit'), E('沼の主',125,17,5,125,'hit heal poison') ],
    elite:E('賞金稼ぎ',140,14,8,80,'double hit wait heavy'),
    boss:{ ...E('「双剣」のレイ',205,10,8,80,''), calc:14, poison:0.6, reward:['flurry','haste'],
      info:'手数が多い。HP半分以下で大きく加速する。反撃は連撃の回数ぶん発動する。',
      ai:[{if:{hpBelow:0.5},once:true,use:'haste'},{if:{prev:'wait'},use:'heavy'},{use:{flurry:35,double:30,hit:20,wait:15}}] } },
  { name:'第3区画', bonus:{}, fights:4, enemies:[
    E('装甲獣',150,23,20,110,'barrier hit hit guard'), E('処刑機',160,27,10,95,'hit wait heavy'), E('増殖核',180,20,8,110,'hit poison heal'),
    E('幻影',140,21,8,70,'triple hit'), E('重戦車',200,26,18,135,'guard wait heavy'), E('簒奪者',140,19,9,92,'drain double') ],
    elite:E('監視者',220,24,16,90,'barrier triple wait heavy drain'),
    boss:{ ...E('「解析」中枢演算体',90,15,140,95,''), calc:30, peel:0.75, reward:['barrier'],
      info:'超高防御だが低HP。攻撃が当たるたび装甲がはがれる。倒すと、こちらの能力に適応して再起動する。',
      ai:[{if:{prev:'wait'},use:'heavy'},{use:{hit:45,double:35,wait:20}}],
      next:{ ...E('「適応」中枢演算体',180,15,10,95,''), poison:0.35, calc:20,
        ai:[{if:{prev:'wait'},use:'heavy'},{if:{hpBelow:0.3},use:{wait:40,triple:60}},{use:{hit:35,double:25,wait:20,barrier:10,heal:10}}] } } },
];
if (typeof module !== 'undefined') module.exports = { BASE, RULES, STAT_NAMES, REF_NAMES, TYPE_NAMES, START_SKILLS, SKILLS, M, AREAS };
