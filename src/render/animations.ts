// 表現層動畫（FX）：核心狀態先行更新（指令執行是瞬間的），這裡訂閱事件後
// 「補播」移動補間、攻擊突進／投射物、傷害飄字、粒子與橫幅。
// 只讀取事件內容，不改動任何核心狀態。

import type { Pos } from '../core/grid';
import { manhattan, posKey } from '../core/grid';
import type { GameState } from '../core/state';
import { isHitBased } from '../core/terrain/terrain';
import type { Side, Unit } from '../core/unit';
import { TEAM_PALETTES, unitLook } from './unitArt';
import { fieldSkillDef } from '../core/fieldSkills';
import type { ActiveSkillDef } from '../core/skills/defs';
import { skillDef, statusDef } from '../core/skills/defs';

export interface FloatText {
  x: number; // 格座標（浮點，格中心 = x + 0.5）
  y: number;
  text: string;
  color: string;
  size: number; // 相對格寬
  age: number;
  delay: number;
  life: number;
}

export interface Particle {
  x: number;
  y: number;
  /** 往上噴的粒子的產生點（格座標）：x、y 相對它的位移以畫面方向繪製；沒有＝沿地面飄 */
  anchor?: { x: number; y: number };
  vx: number;
  vy: number;
  gravity: number;
  color: string;
  size: number;
  age: number;
  delay: number;
  life: number;
}

export interface Projectile {
  from: Pos;
  to: Pos;
  kind: 'arrow' | 'orb' | 'bolt';
  color: string;
  age: number;
  life: number;
}

export interface Ghost {
  pos: Pos;
  owner: Side;
  classId?: string;
  name: string;
  age: number;
  delay: number;
  life: number;
}

export interface Banner {
  text: string;
  sub?: string;
  color: string;
  age: number;
  life: number;
}

interface MoveTween {
  path: Pos[];
  t: number; // 已走的格數（浮點）
  speed?: number; // 格／秒，預設 MOVE_SPEED
}

interface Lunge {
  dir: Pos; // 單位向量（格）
  age: number;
  life: number;
}

const MOVE_SPEED = 7; // 格／秒
const DMG_COLORS = { physical: '#ffd9a0', magic: '#d7a8ff', true: '#ffffff' } as const;

export class FxLayer {
  time = 0;
  floats: FloatText[] = [];
  particles: Particle[] = [];
  projectiles: Projectile[] = [];
  ghosts: Ghost[] = [];
  banner: Banner | null = null;
  shake = 0;
  private moves = new Map<string, MoveTween>();
  private lunges = new Map<string, Lunge>();
  private flashes = new Map<string, { age: number; delay: number }>();
  /** 同一次攻擊（物理＋魔法兩段）只播一次突進／投射物 */
  private lastAttackKey = '';
  private lastAttackTime = -1;
  /** 同格連續飄字往上錯開 */
  private stack = new Map<string, { time: number; count: number }>();

  attach(state: GameState): void {
    const ev = state.events;

    ev.on('unitMoved', ({ unit, path }) => {
      if (path.length < 2) return;
      this.moves.set(unit.id, { path: path.map((p) => ({ ...p })), t: 0 });
    });

    ev.on('afterDamage', ({ source, target, kind, hpDamage, shieldAbsorbed, indirect }) => {
      // 灼燒等間接傷害不是當下出手，不播攻擊動作
      const attacker = indirect ? undefined : source;
      const impact = this.playAttack(attacker?.id, attacker?.pos, target.pos, attacker ? attackKind(attacker) : 'bolt');
      const tp = target.pos;
      if (hpDamage > 0) {
        this.addFloat(tp, `-${hpDamage}`, DMG_COLORS[kind], kind === 'true' ? 0.42 : 0.36, impact);
        this.flashes.set(target.id, { age: 0, delay: impact });
        this.burst(tp, kind === 'magic' ? '#c58bff' : '#ffcf8a', 8, impact, 2.2);
        this.shake = Math.max(this.shake, 0.18);
      } else if (shieldAbsorbed > 0) {
        this.addFloat(tp, `格擋 ${shieldAbsorbed}`, kind === 'magic' ? '#b9a8ff' : '#a8d4ff', 0.26, impact);
        this.burst(tp, '#cfe6ff', 5, impact, 1.6);
      }
    });

    ev.on('unitKilled', ({ unit }) => {
      const delay = this.pendingImpact();
      this.ghosts.push({ pos: { ...unit.pos }, owner: unit.owner, classId: unitLook(unit), name: unit.name, age: 0, delay, life: 0.9 });
      this.burst(unit.pos, TEAM_PALETTES[unit.owner].light, 22, delay + 0.1, 3.5);
      this.addFloat(unit.pos, '陣亡', '#ff6b5b', 0.34, delay + 0.25);
      this.shake = Math.max(this.shake, 0.35);
    });

    ev.on('fieldSkillCast', ({ skillId, caster }) => {
      if (caster) this.addFloat(caster.pos, `${fieldSkillDef(skillId).name}！`, '#9fe8ff', 0.34, 0.05);
    });

    ev.on('goldEarned', ({ unit, amount }) => {
      this.addFloat(unit.pos, `+${amount} 金`, '#ffd966', 0.3, this.pendingImpact() + 0.45);
    });

    ev.on('obstacleDamaged', ({ source, pos, amount, hpLeft, destroyed }, s) => {
      const impact = this.playAttack(source?.id, source?.pos, pos, source ? attackKind(source) : 'bolt');
      // 次數制地形（鐵柵欄）扣的是「下」，寫剩幾下比寫 -1 清楚
      const hit = isHitBased(s.map.tiles[pos.y][pos.x]) ? `剩 ${hpLeft} 下` : `-${amount}`;
      this.addFloat(pos, destroyed ? '擊碎！' : hit, '#e8d3a8', destroyed ? 0.36 : 0.3, impact);
      this.burst(pos, '#a49e90', destroyed ? 26 : 8, impact, destroyed ? 4 : 2.2, 6);
      this.shake = Math.max(this.shake, destroyed ? 0.4 : 0.15);
    });

    ev.on('fortressDamaged', ({ source, pos, hpDamage, shieldAbsorbed, blocked }) => {
      const impact = this.playAttack(source?.id, source?.pos, pos, source ? attackKind(source) : 'bolt');
      const text = blocked ? '無敵' : hpDamage > 0 ? `-${hpDamage}` : `盾 -${shieldAbsorbed}`;
      this.addFloat(pos, text, blocked ? '#fff2b0' : '#e8d3a8', 0.3, impact);
      this.burst(pos, '#d8d0b8', 8, impact, 2.2, 6);
    });

    ev.on('fortressBreached', ({ pos }) => {
      const impact = this.pendingImpact();
      this.addFloat(pos, '城牆破了！', '#ffd27a', 0.32, impact + 0.2);
      this.burst(pos, '#a49e90', 22, impact, 4, 6);
      this.shake = Math.max(this.shake, 0.35);
    });

    ev.on('fortressDestroyed', ({ fortress }) => {
      this.addFloat(fortress.center, `${fortress.name}倒塌！`, '#ffd27a', 0.4, 0.1);
      this.shake = Math.max(this.shake, 0.5);
    });

    ev.on('unitExecuted', ({ unit }) => {
      this.addFloat(unit.pos, '制裁！', '#fff6c0', 0.4, 0.05);
      this.burst(unit.pos, '#fff2a0', 24, 0.05, 3.5);
    });

    ev.on('energyGained', ({ unit, amount }) => {
      this.addFloat(unit.pos, `+${amount} 能量`, '#8fe8ff', 0.28, 0.05);
      for (let i = 0; i < 14; i++) {
        this.particles.push({
          x: unit.pos.x + 0.5 + (Math.random() - 0.5) * 0.6,
          y: unit.pos.y + 0.7,
          anchor: { x: unit.pos.x + 0.5, y: unit.pos.y + 0.7 },
          vx: (Math.random() - 0.5) * 0.3,
          vy: -0.8 - Math.random() * 1.2,
          gravity: 0,
          color: Math.random() > 0.4 ? '#8fe8ff' : '#ffffff',
          size: 0.03 + Math.random() * 0.03,
          age: 0,
          delay: Math.random() * 0.3,
          life: 0.9,
        });
      }
    });

    ev.on('basicAttackBlocked', ({ target }) => {
      this.addFloat(target.pos, '殘影吸收・落空', '#d8c8ff', 0.28, 0.05);
      this.burst(target.pos, '#b9a8ff', 10, 0.05, 1.6);
    });

    ev.on('unitHealed', ({ unit, amount }) => {
      this.addFloat(unit.pos, `+${amount}`, '#8df09a', 0.34, 0.05);
      this.burst(unit.pos, '#8df09a', 8, 0.05, 1.4, -1);
    });

    ev.on('shieldGained', ({ unit, which, amount }) => {
      this.addFloat(unit.pos, `+${amount} ${which === 'p' ? '物盾' : '魔盾'}`, which === 'p' ? '#a8d4ff' : '#b9a8ff', 0.26, 0.05);
    });

    ev.on('statusApplied', ({ unit, statusId }) => {
      const def = statusDef(statusId);
      this.addFloat(unit.pos, def.name, def.kind === 'buff' ? '#a8f0b0' : '#ff9a8a', 0.26, 0.2);
    });

    ev.on('skillCast', ({ caster, skillId, tiles }) => {
      const def = skillDef(skillId);
      if (def.kind !== 'active') return;
      if (caster) this.addFloat(caster.pos, def.name, def.isUltimate ? '#ffd966' : '#ffffff', def.isUltimate ? 0.38 : 0.28, 0);
      const color = skillColor(def);
      for (const p of tiles) this.burst(p, color, def.isUltimate ? 10 : 5, 0.1, 2);
      if (def.isUltimate) this.shake = Math.max(this.shake, 0.3);
    });

    ev.on('moveInterrupted', ({ unit, at, reason }) => {
      // 等走路動畫播完才跳出提示
      const walking = this.moves.get(unit.id);
      const delay = walking ? (walking.path.length - 1) / (walking.speed ?? MOVE_SPEED) : 0;
      const text = { unit: '遭遇敵人！', terrain: '前方受阻！', exhausted: '移動力不足' }[reason];
      this.addFloat(at, text, '#ffb04a', 0.3, delay);
      if (reason !== 'exhausted') this.shake = Math.max(this.shake, 0.2);
    });

    ev.on('unitPushed', ({ unit, from, to, cause }) => {
      this.moves.set(unit.id, { path: [{ ...from }, { ...to }], t: 0, speed: 3 });
      if (cause === 'skill') return;
      this.addFloat(to, cause === 'wind' ? '被風吹動' : '被水流沖走', cause === 'wind' ? '#e8f4ff' : '#8fd0ff', 0.24, 0.05);
      if (cause === 'wind') {
        for (let i = 0; i < 10; i++) {
          this.particles.push({
            x: from.x + 0.5, y: from.y + 0.2 + Math.random() * 0.6,
            vx: (to.x - from.x) * (2 + Math.random() * 2), vy: (to.y - from.y) * (2 + Math.random() * 2),
            gravity: 0, color: 'rgba(255,255,255,0.8)', size: 0.02 + Math.random() * 0.02,
            age: 0, delay: Math.random() * 0.15, life: 0.5,
          });
        }
      }
    });

    ev.on('unitDrowned', ({ unit, count, fatal }) => {
      this.addFloat(unit.pos, fatal ? '溺斃' : `落水 ${count}/${state.config.drownDeathCount}`, '#6fc8ff', 0.28, 0);
      this.burst(unit.pos, '#bfe8ff', 16, 0, 2.6, 5);
    });

    ev.on('roundStart', ({ round }) => {
      this.banner = { text: `第 ${round} 輪`, color: '#ffd966', age: 0, life: 1.4 };
    });
  }

  showBanner(text: string, sub: string | undefined, color: string, life = 1.4): void {
    this.banner = { text, sub, color, age: 0, life };
  }

  /** 是否還有移動補間在播（播放中不建議接受新輸入時可參考） */
  busy(): boolean {
    return this.moves.size > 0;
  }

  update(dt: number): void {
    this.time += dt;
    for (const [id, m] of this.moves) {
      m.t += dt * (m.speed ?? MOVE_SPEED);
      if (m.t >= m.path.length - 1) this.moves.delete(id);
    }
    for (const [id, l] of this.lunges) {
      l.age += dt;
      if (l.age >= l.life) this.lunges.delete(id);
    }
    for (const [id, f] of this.flashes) {
      f.age += dt;
      if (f.age > f.delay + 0.3) this.flashes.delete(id);
    }
    this.floats = this.floats.filter((f) => (f.age += dt) < f.delay + f.life);
    this.particles = this.particles.filter((p) => {
      p.age += dt;
      if (p.age < p.delay) return true;
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      return p.age < p.delay + p.life;
    });
    this.projectiles = this.projectiles.filter((p) => (p.age += dt) < p.life);
    this.ghosts = this.ghosts.filter((g) => (g.age += dt) < g.delay + g.life);
    if (this.banner && (this.banner.age += dt) >= this.banner.life) this.banner = null;
    this.shake = Math.max(0, this.shake - dt * 1.5);
  }

  /** 單位目前的顯示位置（格座標浮點）；含移動補間與攻擊突進 */
  displayPos(unit: Unit): { x: number; y: number; moving: boolean } {
    let x = unit.pos.x;
    let y = unit.pos.y;
    let moving = false;
    const m = this.moves.get(unit.id);
    if (m) {
      const i = Math.floor(m.t);
      const f = easeInOut(m.t - i);
      const a = m.path[Math.min(i, m.path.length - 1)];
      const b = m.path[Math.min(i + 1, m.path.length - 1)];
      x = a.x + (b.x - a.x) * f;
      y = a.y + (b.y - a.y) * f;
      moving = true;
    }
    const l = this.lunges.get(unit.id);
    if (l) {
      const k = Math.sin((l.age / l.life) * Math.PI) * 0.28;
      x += l.dir.x * k;
      y += l.dir.y * k;
    }
    return { x, y, moving };
  }

  flashOf(unitId: string): number {
    const f = this.flashes.get(unitId);
    if (!f || f.age < f.delay) return 0;
    return Math.max(0, 1 - (f.age - f.delay) / 0.3);
  }

  // ── 內部 ──

  /** 播放攻擊動作，回傳命中延遲（秒），讓飄字在命中瞬間才出現 */
  private playAttack(sourceId: string | undefined, from: Pos | undefined, to: Pos, kind: Projectile['kind']): number {
    if (!sourceId || !from) return 0.05;
    const key = `${sourceId}>${posKey(to)}`;
    const dist = manhattan(from, to);
    const flight = dist <= 1 ? 0.12 : Math.min(0.45, 0.12 + dist * 0.06);
    if (key === this.lastAttackKey && this.time - this.lastAttackTime < 0.05) {
      return flight; // 同一次攻擊的第二段傷害
    }
    this.lastAttackKey = key;
    this.lastAttackTime = this.time;
    const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    const dir = { x: (to.x - from.x) / len, y: (to.y - from.y) / len };
    this.lunges.set(sourceId, { dir, age: 0, life: dist <= 1 ? 0.24 : 0.16 });
    if (dist > 1) {
      this.projectiles.push({
        from: { ...from },
        to: { ...to },
        kind,
        color: kind === 'orb' ? '#c58bff' : '#f4f4f4',
        age: 0,
        life: flight,
      });
    }
    return flight;
  }

  private pendingImpact(): number {
    // 陣亡發生在 afterDamage 之後的同一刻；沿用剛播放攻擊的命中延遲
    if (this.time - this.lastAttackTime < 0.05) {
      const p = this.projectiles[this.projectiles.length - 1];
      return p && p.age === 0 ? p.life : 0.12;
    }
    return 0.05;
  }

  private addFloat(pos: Pos, text: string, color: string, size: number, delay: number): void {
    const key = posKey(pos);
    const s = this.stack.get(key);
    const count = s && this.time - s.time < 0.1 ? s.count + 1 : 0;
    this.stack.set(key, { time: this.time, count });
    this.floats.push({
      x: pos.x + 0.5 + (count % 2 === 0 ? 0 : 0.18),
      y: pos.y + 0.35 - count * 0.28,
      text,
      color,
      size,
      age: 0,
      delay: delay + count * 0.08,
      life: 1.1,
    });
  }

  private burst(pos: Pos, color: string, n: number, delay: number, speed: number, gravity = 3): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.3 + Math.random() * 0.7);
      this.particles.push({
        x: pos.x + 0.5,
        y: pos.y + 0.5,
        anchor: { x: pos.x + 0.5, y: pos.y + 0.5 },
        vx: Math.cos(a) * v * 0.5,
        vy: Math.sin(a) * v * 0.5 - 0.8,
        gravity,
        color,
        size: 0.025 + Math.random() * 0.04,
        age: 0,
        delay,
        life: 0.5 + Math.random() * 0.4,
      });
    }
  }
}

function attackKind(u: Unit): Projectile['kind'] {
  if (u.classId === 'mage') return 'orb';
  if (u.classId === 'archer') return 'arrow';
  return u.base.mAtk > u.base.pAtk ? 'orb' : 'arrow';
}

function skillColor(def: ActiveSkillDef): string {
  for (const e of def.effects) {
    if (e.type === 'terrainTransform') return { heat: '#ff9a4a', freeze: '#a8ecff', destroy: '#ff9a4a' }[e.tag];
  }
  if (def.targeting.affects === 'allies') return '#ffe08a';
  return def.effects.some((e) => e.type === 'damage' && e.dmg === 'magic') ? '#8fb8ff' : '#e8f0ff';
}

function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}
