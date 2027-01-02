// 全域平衡數值表（計畫書第 8 節），全部集中於此、全部可調。

export const config = {
  // ── 能量 ──
  /** 單人回合開始自動回復能量 */
  energyRegenPerTurn: 10,
  /** 經過/佔領能量站獲得 */
  stationEnergyGain: 20,
  /** 能量站冷卻輪數 */
  stationRechargeRounds: 3,

  // ── 水 ──
  /** 非適水性輪末在水中扣血 */
  drownDamage: 200,
  /** 累計落水次數達此值陣亡 */
  drownDeathCount: 3,

  // ── 冰雪 ──
  /** 冰上速度加成（= +1 步） */
  iceSpeedBonus: 10,
  /** 索引 = 雪級 0–3 的速度懲罰 */
  snowSpeedPenalty: [0, -10, -20, -30] as const,
  /** 每被經過 N 次雪降 1 級 */
  snowPassDowngrade: 3,
  /** 每 N 輪全場雪級 +1（上限 3） */
  snowGrowRounds: 5,

  // ── 殲滅戰縮圈 ──
  shrinkStartRound: 15,
  shrinkInterval: 3,
  /** 圈外每輪扣血 */
  outsideZoneDamage: 300,

  // ── 搶奪攻防戰 ──
  respawnRounds: 3,
  carrierSpeedPenalty: -10,
  carrierStepExtraCost: 0.5,
  carrierEnergyCostMult: 1.5,
  /** 這一輪結束還沒分出勝負就平手（搶奪戰沒有縮圈，雙方都守著不出門會永遠打不完） */
  ctfRoundLimit: 40,

  // ── 經濟 ──
  killBounty: 100,
  /** 擊殺野怪的賞金（野怪定義未覆寫時） */
  creepBounty: 50,
  /** 野怪重生間隔（輪；野怪定義未覆寫時） */
  creepRespawnRounds: 5,
  itemSlots: 3,
  /** 賣出裝備退還的價格比例（無條件捨去） */
  itemSellRatio: 0.5,

  // ── 戰場技能 ──
  /** 發大財：該輪收入倍率 */
  richMultiplier: 2,
  /** 發大財：立即獲得的基礎金幣 */
  richBaseGold: 30,
  /** 斬殺：生命門檻（%） */
  executeThresholdPct: 15,
  /** 斬殺成功後的攻擊加成 */
  executeAtkBonus: { pAtk: 100, mAtk: 100 },
  /** 能量復甦：每回合額外回復 */
  energyRegenBuffAmount: 10,
  /** 能量復甦：持續回合 */
  energyRegenBuffRounds: 3,
  /** 傳送：延遲的角色回合數 */
  teleportDelayTurns: 3,
  /** 傳送：目的地距友軍半徑 */
  teleportAllyRadius: 2,
  /** 瞬移：可穿過障礙物格數 */
  blinkObstaclePierce: 2,
  /** 瞬移：直線最遠距離 */
  blinkRange: 3,
  /** 治療：施放者周圍多少格內的友軍（含自己） */
  healRadius: 2,
  /** 治療：每名友軍回復量 */
  healAllAmount: 300,
  /** 治療：N 回合內再用效果 −50% */
  healDiminishRounds: 3,
  /**
   * 戰場技能 CD：以配備者自己的回合計，用過後要經過這麼多個自己的回合才能再用（開局可直接用）。
   * 我的回合不在此列，改用次數（fieldSkillCharges）
   */
  fieldSkillCooldowns: { heal: 4, energyRestore: 4, teleport: 5, blink: 3, execute: 6, rich: 6 } as Record<string, number>,
  /** 次數制的戰場技能：整場可用的次數 */
  fieldSkillCharges: { interrupt: 2 } as Record<string, number>,

  // ── 選角（地圖未指定時） ──
  /** 每方出戰人數 */
  defaultTeamSize: 4,
  /** 每方 ban 數 */
  defaultBansPerSide: 1,

  // ── 幾何 ──
  /** 半徑判定：manhattan（菱形）/ chebyshev（方形） */
  rangeMetric: 'manhattan' as 'manhattan' | 'chebyshev',

  // ── 除錯 ──
  /** true = 關閉迷霧、全圖可見（除錯用；遊戲中可由 HUD 開關切換） */
  debugFullVision: false,
};

export type GameConfig = typeof config;
