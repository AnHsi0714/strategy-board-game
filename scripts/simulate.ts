// 自動對戰模擬：雙方都由 core/ai 操作，隨機陣容反覆對戰，統計每名角色的勝率與輸出，作為調平衡的參考。
// 用法：npm run sim -- [場數=400] [種子=1]
// AI 是簡單的貪婪策略，結果反映「數值與技能在一般打法下的強弱」，不代表高手對戰的勝率。

import { MAPS } from '../src/data/maps/index';
import { playAiTurn } from '../src/core/ai';
import { autoDeployPositions } from '../src/core/draft';
import { gameModeOf } from '../src/core/modes/index';
import { Rng } from '../src/core/rng';
import { registerRules, spawnUnit, UNIT_TEMPLATES } from '../src/core/setup';
import { createGameState, loadMap, unitById, type MapData } from '../src/core/state';
import { startNextRound } from '../src/core/turnOrder';
import { skillDef } from '../src/core/skills/defs';
import { isPlayerUnit, movePoints, type PlayerId, type Unit } from '../src/core/unit';

/** 超過這麼多輪還沒分出勝負就算平手（殲滅戰會縮圈，正常不會拖到這裡） */
const MAX_ROUNDS = 80;
/** 用來模擬的地圖：中小型、角色數夠的 1V1 地圖 */
const SIM_MAPS = ['雙河渡口', '峽谷遭遇戰', '冰湖對角'];

interface CharStats {
  games: number;
  wins: number;
  draws: number;
  dealt: number;
  taken: number;
  kills: number;
  deaths: number;
  leaderGames: number;
  leaderWins: number;
}

const games = Number(process.argv[2] ?? 400);
const seed = Number(process.argv[3] ?? 1);
const rng = new Rng(seed);
const maps: MapData[] = MAPS.filter((m) => SIM_MAPS.includes(m.name)).map(loadMap);
const stats = new Map<string, CharStats>(
  UNIT_TEMPLATES.map((t) => [t.id, { games: 0, wins: 0, draws: 0, dealt: 0, taken: 0, kills: 0, deaths: 0, leaderGames: 0, leaderWins: 0 }]),
);
/** 角色 → 技能 id／普攻 → 總次數（看 AI 實際怎麼用這名角色） */
const usage = new Map<string, Map<string, number>>(UNIT_TEMPLATES.map((t) => [t.id, new Map()]));
const bump = (classId: string, key: string) => {
  const m = usage.get(classId)!;
  m.set(key, (m.get(key) ?? 0) + 1);
};
const sideWins: Record<PlayerId | 'draw', number> = { A: 0, B: 0, draw: 0 };
let totalRounds = 0;

function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function playMatch(index: number): void {
  const map = maps[index % maps.length];
  const ids = shuffle(UNIT_TEMPLATES.map((t) => t.id)).slice(0, map.teamSize * 2);
  const picks: Record<PlayerId, string[]> = { A: ids.slice(0, map.teamSize), B: ids.slice(map.teamSize) };
  const units: Unit[] = [];
  const leaders: Partial<Record<PlayerId, string>> = {};
  for (const side of ['A', 'B'] satisfies PlayerId[]) {
    const positions = autoDeployPositions(map, side, picks[side].length);
    const leaderIndex = rng.int(0, picks[side].length - 1);
    picks[side].forEach((id, i) => {
      const unit = spawnUnit(id, side, positions[i]);
      units.push(unit);
      if (i === leaderIndex) leaders[side] = unit.id;
    });
  }
  const state = createGameState(map, units, { seed: seed * 100003 + index, leaders, modeId: 'annihilation' });
  state.config = { ...state.config, debugFullVision: true };
  registerRules(state);

  const classOf = (u: Unit | undefined) => (u && isPlayerUnit(u) ? u.classId : undefined);
  state.events.on('afterDamage', ({ source, target, hpDamage }) => {
    const s = classOf(source);
    const t = classOf(target);
    if (s) stats.get(s)!.dealt += hpDamage;
    if (t) stats.get(t)!.taken += hpDamage;
  });
  state.events.on('skillCast', ({ caster, skillId }) => {
    const c = classOf(caster);
    if (c) bump(c, skillDef(skillId).name);
  });
  state.events.on('basicAttacked', ({ attacker }) => {
    const c = classOf(attacker);
    if (c) bump(c, '普攻');
  });
  state.events.on('unitKilled', ({ unit, killer }) => {
    const k = classOf(killer);
    const d = classOf(unit);
    if (k && killer?.owner !== unit.owner) stats.get(k)!.kills++;
    if (d) stats.get(d)!.deaths++;
  });

  const mode = gameModeOf('annihilation');
  startNextRound(state);
  let victory = mode.checkVictory(state);
  while (!victory && state.round <= MAX_ROUNDS) {
    const id = state.turnQueue.currentUnitId();
    const unit = id ? unitById(state, id) : undefined;
    if (!unit) break;
    const ctx = state.turnQueue.resumeContext() ?? { movePointsLeft: movePoints(unit, state) };
    playAiTurn(state, ctx);
    victory = mode.checkVictory(state);
  }
  const winner = victory?.winner ?? 'draw';
  sideWins[winner]++;
  totalRounds += state.round;
  for (const side of ['A', 'B'] satisfies PlayerId[]) {
    for (const u of units.filter((x) => x.owner === side)) {
      const s = stats.get(u.classId!)!;
      s.games++;
      if (winner === side) s.wins++;
      if (winner === 'draw') s.draws++;
      if (u.id === leaders[side]) {
        s.leaderGames++;
        if (winner === side) s.leaderWins++;
      }
    }
  }
}

const started = Date.now();
for (let i = 0; i < games; i++) playMatch(i);

const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : '-');
const avg = (a: number, b: number) => (b ? Math.round(a / b) : 0);
console.log(`共 ${games} 場（地圖：${SIM_MAPS.join('、')}；種子 ${seed}；${((Date.now() - started) / 1000).toFixed(1)} 秒）`);
console.log(`藍方勝 ${pct(sideWins.A, games)}、紅方勝 ${pct(sideWins.B, games)}、平手 ${pct(sideWins.draw, games)}；平均 ${(totalRounds / games).toFixed(1)} 輪`);
console.log('');
console.log('角色\t場數\t勝率\t平手\t每場輸出\t每場承傷\t每場擊殺\t陣亡率\t當隊長勝率');
const rows = [...stats.entries()].sort((a, b) => b[1].wins / (b[1].games || 1) - a[1].wins / (a[1].games || 1));
for (const [id, s] of rows) {
  const name = UNIT_TEMPLATES.find((t) => t.id === id)!.name;
  console.log(
    [name, s.games, pct(s.wins, s.games), pct(s.draws, s.games), avg(s.dealt, s.games), avg(s.taken, s.games), (s.kills / (s.games || 1)).toFixed(2), pct(s.deaths, s.games), `${pct(s.leaderWins, s.leaderGames)}（${s.leaderGames}）`].join('\t'),
  );
}
console.log('');
console.log('每場平均使用次數');
for (const [id, s] of rows) {
  const name = UNIT_TEMPLATES.find((t) => t.id === id)!.name;
  const parts = [...usage.get(id)!.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${(n / (s.games || 1)).toFixed(1)}`);
  console.log(`${name}：${parts.join('、')}`);
}
