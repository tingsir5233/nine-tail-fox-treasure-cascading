/* 九尾狐寶藏 Cascading — Cocos 版進入點：5×5 相連消除、連鎖倍率、狐仙祝福。共用介面在 SlotBase.ts，數學在 engine.js。 */
import { _decorator } from 'cc';
import { SlotBase, GameDef, StepPlayer } from './SlotBase';
import { fmt, round2 } from './ui';

const { ccclass } = _decorator;

@ccclass('Main')
export class Main extends SlotBase {
  def: GameDef = {
    name: 'Cascading',
    gameId: 'cascading',
    storeKey: 'foxslot',
    boardInner: { land: 520, port: 600 },
    tabletTitle: '連鎖倍率',
    tabletRows: 3,
    payTitle: '賠付表（單位：投注倍數）',
    rtpNote: '理論回報率（RTP）約 96%，由 Node 模擬數千萬局估算，仍有隨機誤差，並非保證。',
    simNote: '單局標準差很大（連鎖倍率會放大尾端）：10 萬局的 RTP 誤差約 ±10%，50 萬局約 ±7%，200 萬局約 ±3.5%；要看到 ±1% 需要上千萬局，請改用 Node 腳本。',
  };

  // 開場展示盤面：8 種符號斜向錯開，上下左右相鄰一定不同，不會出現 5 連群組（看起來像中獎但沒派彩）
  protected idleSymbol(i: number) { return [0, 4, 1, 5, 2, 6, 3, 7][(((i / 5) | 0) * 2 + i % 5) % 8]; }

  // 倍率石板：由上到下顯示「再兩階、下一階、目前」；到頂時改顯示前兩階
  protected tabletValues(m: number) {
    const mx = this.CFG.maxMult;
    const list = m >= mx ? [mx / 4, mx / 2, mx] : [Math.min(m * 4, mx), Math.min(m * 2, mx), m];
    return list.map(v => '×' + v);
  }
  protected onRoundStart() { this.sfx('spin'); this.fsbar(null); }
  protected onRoundEnd() { this.setTablet(1); }
  protected roundNotes(round: any) {
    const note: string[] = [];
    if (round.blessed) note.push('狐仙祝福');
    if (round.freeSpins) note.push(`免費旋轉 ${round.freeSpins} 次（${round.bonusCount} BONUS）`);
    return note;
  }

  protected payHead(n: number) { return n === this.E.PAY_MAX ? n + '+' : String(n); }
  protected ruleLines() {
    const CFG = this.CFG, fsKeys = Object.keys(CFG.fsSpins);
    return [
      `5×5 盤面。${CFG.minCluster} 個或以上相同符號（Wild 可替代）以上下左右相連，即為獲勝。`,
      '獲勝符號消除，其中一格變成 Wild，其餘符號掉落補位；只要持續出現新的獲勝，就會連鎖。',
      `連鎖倍率從 ×1 開始，每次連鎖獲勝後翻倍，上限 ×${CFG.maxMult}；每個新回合重置。`,
      `狐仙祝福：每回合開始時有約 ${+(CFG.blessP * 100).toFixed(1)}% 機率，倍率直接提升 1–${CFG.blessMaxLv} 階。`,
      `初始盤面出現 ${fsKeys.join(' / ')} 個 BONUS：免費旋轉 ${fsKeys.map(k => CFG.fsSpins[k]).join(' / ')} 次。免費旋轉期間倍率不重置（從 ×1 起算）、不會出現 BONUS。`,
      `Wild 不能替代 BONUS。單回合最高贏分為投注的 ${fmt(CFG.cap)} 倍，達到即結束該回合。`,
      '鍵盤空白鍵可快速旋轉。',
    ];
  }

  /** 依 fall（每格下落幾列）播放掉落；wildNew 為新 Wild 落定的位置 */
  private renderGrid(g: number[], fall: number[] | null, wildNew: number) {
    for (let i = 0; i < this.N; i++) {
      this.setTile(i, g[i]);
      const f = fall ? fall[i] : this.ROWS; // null = 整盤從上方落下
      if (f > 0) this.drop(i, f, (i % this.COLS) * 0.02);
      else this.placeNow(i);
    }
    if (wildNew >= 0) this.spawnCell(wildNew);
  }

  protected players(): Record<string, StepPlayer> {
    return {
      spin: async st => {
        this.setTablet(st.mult);
        this.renderGrid(st.grid, null, -1);
        if (st.blessed) { this.sfx('bless'); await this.banner('狐仙祝福！', `倍率提升至 ×${st.mult}`, 1100); }
        await this.sleep(450);
      },
      freeStart: async st => {
        this.sfx('bonus');
        await this.banner(`免費旋轉 ×${st.spins}`, '倍率不重置，從 ×1 開始', 1500);
        this.setTablet(1);
        this.fsbar(`免費旋轉 0 / ${st.spins}`);
      },
      freeSpin: async st => {
        this.fsbar(`免費旋轉 ${st.index} / ${st.total}`);
        this.setTablet(st.mult);
        this.renderGrid(st.grid, null, -1);
        this.sfx('spin');
        await this.sleep(450);
      },
      win: async (st, ctx) => {
        this.setTablet(st.mult);
        st.clusters.forEach((cl: any) => {
          cl.cells.forEach((i: number) => this.markWin(i));
          this.floatText(cl.cells[Math.floor(cl.cells.length / 2)], '+' + fmt(round2(cl.pay * st.mult * ctx.bet)));
        });
        this.sfx('win', Math.min(4, 1 + Math.floor(Math.log2(st.mult))));
        this.showStep(ctx, st.stepWin);
        await this.sleep(650);
        st.removed.forEach((i: number) => this.popCell(i));
        this.sfx('pop');
        await this.sleep(300);
        this.renderGrid(st.after, st.fall, st.wildNew);
        this.sfx('wild');
        await this.sleep(520);
      },
    };
  }
}
