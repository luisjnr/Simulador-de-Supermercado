import Phaser from 'phaser';
import { MarketManager, type MarketItem, type ShelfProduct } from '../../systems/economy/MarketManager';
import { AStarGrid, type Point2D } from '../../systems/navigation/AStarGrid';

import { MAP_WIDTH, MAP_HEIGHT, ENTRANCE, SPAWNS as ENTRANCE_SPAWNS, BASKETS as BASKET_PICKUP_POINTS, CHECKOUTS, STOCK_ROOM, STOCK_DOOR, queuePoint, QUEUE_CAPACITY } from '../layout';
const MAP_ORIGIN = 0;
// 5,5x deixa o expediente mais legível: 4 minutos simulados duram cerca de 44 s reais.
// O mesmo multiplicador é aplicado ao relógio, deslocamento e atendimento.
const SIMULATION_SPEED = 5.5;
const NPC_SCALE = 0.12;
const NPC_SPAWN = {
  minPerDay: 20,
  maxPerDay: 28,
  firstDelayMin: 2.5,
  firstDelayMax: 4.5,
  scheduleRatio: 0.78,
  retryDelay: 1.0,
} as const;
const NPC_KEYS = [
  'cliente_executivo', 'cliente_capacete', 'cliente_azul', 'cliente_mochila',
  'entregador', 'cliente_idoso', 'cliente_bone', 'cliente_jaleco', 'cliente_oculos',
];
interface Customer {
  id: number;
  sprite: Phaser.GameObjects.Sprite;
  shadow: Phaser.GameObjects.Ellipse;
  bubble: Phaser.GameObjects.Text | null;
  basket: Phaser.GameObjects.Image;
  basketItems: string[];
  browseTimer: number;
  key: string;
  x: number;
  y: number;
  path: Point2D[];
  pathIndex: number;
  speed: number;
  state: 'gettingBasket' | 'shopping' | 'queue' | 'returningBasket' | 'leaving';
  interests: string[];
  interestIndex: number;
  budget: number;
  threshold: number;
  basketTotal: number;
  basketCount: number;
  laneIndex: number;
  waitTimer: number;
  serviceTimer: number;
  serviceStarted: boolean;
  arrived: boolean;
  queueSlotIndex: number;
  destination: Point2D;
  walkPhase: number;
  stuckTimer: number;
  recoveryAttempts: number;
}

export class MarketScene extends Phaser.Scene {
  private readonly market: MarketManager;
  private readonly navigation = new AStarGrid();
  private readonly customers: Customer[] = [];
  private laneQueues: Customer[][] = [[]];
  private selectionGraphics!: Phaser.GameObjects.Graphics;
  private shelfGraphics!: Phaser.GameObjects.Graphics;
  private readonly shelfLockLabels: Phaser.GameObjects.Text[] = [];
  private selectedShelfId = 'arroz';
  private nextCustomerId = 1;
  private nextNpcIndex = 0;
  private spawnTimer = 0;
  private daySpawnTarget = 0;
  private daySpawned = 0;
  private uiTimer = 0;
  private stockVisualSignature = "";
  private readonly queueToleranceSeconds = 65;
  private dialoguesEnabled = true;
  private dialogueCooldown = 0;
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private readonly cashierLights: Phaser.GameObjects.Arc[] = [];
  private readonly cashierActors: Phaser.GameObjects.Sprite[] = [];
  private readonly scannerParcels: Phaser.GameObjects.Image[] = [];
  private worker: {sprite:Phaser.GameObjects.Sprite;parcel:Phaser.GameObjects.Image;x:number;y:number;path:Point2D[];index:number;job:string|null;phase:"idle"|"out"|"back";timer:number}|null=null;
  private readonly cashierVisuals: Phaser.GameObjects.Container[] = [];

  constructor(market: MarketManager) {
    super({ key: 'MarketScene' });
    this.market = market;
  }

  preload(): void {
    for (const key of NPC_KEYS) {
      this.load.image(key, `/assets/npcs/${key}.png`);
      this.load.spritesheet(`${key}_walk`, `/assets/npcs/${key}_walk.png`, { frameWidth:64, frameHeight:64 });
    }
    for(let i=0;i<5;i++) this.load.image(`basket_${i}`, `/assets/props/basket_${i}.png`);
    for(const key of ['cashier','stocker','terminal','parcel']) this.load.image(key, `/assets/props/${key}.png`);
    this.load.spritesheet('cashier_scan','/assets/props/cashier_scan.png',{frameWidth:64,frameHeight:64});
    this.load.spritesheet('stocker_walk','/assets/props/stocker_walk.png',{frameWidth:64,frameHeight:64});
  }

  create(): void {
    this.cameras.main.setBackgroundColor('#203830');
    this.drawStoreEnvironment();
    this.shelfGraphics = this.add.graphics().setDepth(2);
    this.refreshShelfGraphics();
    for (const key of NPC_KEYS) this.anims.create({ key:`${key}-walk`, frames:this.anims.generateFrameNumbers(`${key}_walk`, {start:0,end:7}), frameRate:12, repeat:-1 });
    this.anims.create({key:'cashier-work',frames:this.anims.generateFrameNumbers('cashier_scan',{start:0,end:3}),frameRate:5,repeat:-1});
    this.anims.create({key:'stocker-walk',frames:this.anims.generateFrameNumbers('stocker_walk',{start:0,end:7}),frameRate:10,repeat:-1});
    this.selectionGraphics = this.add.graphics().setDepth(5);
    this.drawSelection();
    this.syncLanes();

    this.game.events.on('market-opened', this.onMarketOpened, this);
    this.game.events.on('restart-simulation', this.resetSimulation, this);
    this.game.events.on('shelf-upgrades-changed', () => {
      this.refreshShelfGraphics();
      this.drawSelection();
      this.game.events.emit('refresh-ui');
    });
    this.game.events.on('shelf-selected', (id: string) => {
      this.selectedShelfId = id;
      this.drawSelection();
    });
    this.game.events.emit('refresh-ui');
  }

  update(_time: number, delta: number): void {
    const realDt = Math.min(delta / 1000, 0.05);
    const simDt = realDt * SIMULATION_SPEED;
    this.syncLanes();
    this.dialogueCooldown = Math.max(0, this.dialogueCooldown-realDt);
    this.cashierLights.forEach((light,i) => {
      const busy = this.laneQueues[i]?.[0]?.serviceStarted;
      light.setFillStyle(busy ? 0xffc65e : this.market.phase === 'open' ? 0x67e4aa : 0x71817b);
      light.setAlpha(busy && !this.reducedMotion ? 0.75+0.25*Math.sin(_time/150) : 1);
    });

    if (this.market.phase === 'open') {
      this.market.elapsedSeconds += simDt;
      if (this.daySpawned < this.daySpawnTarget) {
        this.spawnTimer -= simDt;
        if (this.spawnTimer <= 0) {
          if (this.spawnCustomer()) {
            this.daySpawned += 1;
            const remaining = this.daySpawnTarget - this.daySpawned;
            this.spawnTimer = remaining > 0
              ? (this.market.dayDurationSeconds * NPC_SPAWN.scheduleRatio / this.daySpawnTarget)
                * Phaser.Math.FloatBetween(0.82, 1.18)
              : Number.POSITIVE_INFINITY;
          } else {
            // Mantém um intervalo curto entre chegadas em caso de falha momentânea.
            this.spawnTimer = NPC_SPAWN.retryDelay;
          }
        }
      }
      if (this.market.elapsedSeconds >= this.market.dayDurationSeconds) this.market.beginClosing();
    }

    this.cashierActors.forEach((actor,i)=>{
      const busy=!!this.laneQueues[i]?.[0]?.serviceStarted;
      if(busy && !this.reducedMotion){if(!actor.anims.isPlaying)actor.play('cashier-work');}
      else if(actor.anims.isPlaying){actor.stop();actor.setTexture('cashier');}
      const parcel=this.scannerParcels[i]; if(parcel){parcel.setVisible(busy);parcel.setPosition(CHECKOUTS[i].cashierX-22+(this.reducedMotion?0:((_time%650)/650)*33),CHECKOUTS[i].cashierY-26);}
    });
    this.updateWorker(simDt);
    this.moveCustomers(simDt);
    this.processQueues(simDt);

    if (this.market.phase === 'closing' && this.customers.length === 0 && (!this.worker || this.worker.phase === 'idle')) {
      this.market.finishDay();
      this.game.events.emit('refresh-ui');
    }

    this.uiTimer += realDt;
    if (this.uiTimer >= 0.35) {
      this.uiTimer = 0;
      const signature=this.market.shelves.map(s=>s.products.map(p=>p.stock).join(',')).join('|');
      if(this.shelfGraphics&&signature!==this.stockVisualSignature){this.stockVisualSignature=signature;this.shelfGraphics.clear();this.drawProductShelves(this.shelfGraphics);}
      this.game.events.emit('refresh-ui');
    }
  }

  setDialoguesEnabled(enabled: boolean): void {
    this.dialoguesEnabled = enabled;
    if (!enabled) for (const customer of this.customers) this.clearBubble(customer);
  }

  getActiveCustomerCount(): number { return this.customers.length; }
  getQueueLength(): number { return this.laneQueues.reduce((sum, lane) => sum + lane.length, 0); }
  getDailySpawnProgress(): { spawned: number; target: number } {
    if (this.market.phase === 'preparation') return { spawned: 0, target: 0 };
    return { spawned: this.daySpawned, target: this.daySpawnTarget };
  }

  // ---------------------------------------------------------------------------
  // Mapa construído com formas independentes: paredes, piso, mobiliário e produtos
  // podem ser alterados sem editar uma imagem achatada.
  // ---------------------------------------------------------------------------

  private drawStoreEnvironment(): void {
    const g=this.add.graphics().setDepth(0);
    this.rect(g,0,0,MAP_WIDTH,MAP_HEIGHT,0x203b35);
    this.rect(g,10,8,748,494,0x305d4b);
    this.rect(g,20,30,728,462,0xded8c2);
    for(let y=32;y<492;y+=32)for(let x=20;x<748;x+=32){const w=Math.min(32,748-x),h=Math.min(32,492-y);this.rect(g,x,y,w,h,((x+y-52)/32)%2===0?0xeee6d1:0xe6ddc7);this.outline(g,x,y,w,h,0xb7ad94,.45);}
    this.rect(g,10,8,748,24,0x284f43);this.rect(g,10,8,748,5,0x76a76d);
    this.rect(g,10,32,10,460,0x315b49);this.rect(g,748,32,10,460,0x315b49);
    this.rect(g,10,492,320,10,0x315b49);this.rect(g,438,492,320,10,0x315b49);
    this.add.text(384,19,'M E R C A D O   T Y C O O N',{fontFamily:'Arial',fontSize:'12px',fontStyle:'bold',color:'#f6edce'}).setOrigin(.5).setDepth(2);
    // Corredores, entrada e zonas de atendimento.
    for(const x of [265,503])for(let y=180;y<393;y+=24)this.rect(g,x,y,3,10,0xb8ad94,.65);
    this.rect(g,330,476,108,20,0x395d4a);this.rect(g,336,480,96,12,0xe1b560);
    this.add.text(384,486,'ENTRADA / SAÍDA',{fontFamily:'Arial',fontSize:'9px',color:'#52391d',fontStyle:'bold'}).setOrigin(.5).setDepth(2);
    for(const x of [334,434]){
      this.rect(g,x-22,426,44,12,0x56756c);this.outline(g,x-22,426,44,12,0x2b5048);
      for(const off of [-14,0,14])this.add.image(x+off,429,'basket_0').setDisplaySize(18,15).setDepth(3);
      this.add.text(x,416,'CESTAS',{fontFamily:'Arial',fontSize:'9px',color:'#355c50',fontStyle:'bold'}).setOrigin(.5).setDepth(3);
    }
    for(const c of CHECKOUTS){this.rect(g,c.rect.x-8,400,c.rect.width+16,82,0xc9d5c4,.7);this.outline(g,c.rect.x-8,400,c.rect.width+16,82,0x879b87);}
    const r=STOCK_ROOM;
    this.rect(g,r.x,r.y,r.width,r.height,0x4d6964);this.rect(g,r.x+5,r.y+5,r.width-10,r.height-10,0xc8bc9e);
    for(const y of [62,90,116])for(const x of [618,645,672,699,724])this.add.image(x,y,'parcel').setDisplaySize(19,17).setDepth(3);
    this.rect(g,654,136,32,10,0x1e524c);this.add.text(670,46,'ESTOQUE',{fontFamily:'Arial',fontSize:'12px',fontStyle:'bold',color:'#fff5d4',backgroundColor:'#34564e',padding:{x:5,y:3}}).setOrigin(.5).setDepth(4);
    this.add.text(670,151,'ACESSO',{fontFamily:'Arial',fontSize:'8px',color:'#375b53',fontStyle:'bold'}).setOrigin(.5).setDepth(3);
  }

  private drawProductShelves(g: Phaser.GameObjects.Graphics): void {
    for (const shelf of this.market.shelves) this.drawShelfFixture(g, shelf);
  }

  private refreshShelfGraphics(): void {
    this.shelfGraphics.clear();
    for (const label of this.shelfLockLabels) label.destroy();
    this.shelfLockLabels.splice(0, this.shelfLockLabels.length);

    this.drawProductShelves(this.shelfGraphics);
    for (const shelf of this.market.shelves) {
      const labels: Record<string, string> = {
        frutas: 'HORTIFRUTI',
        arroz: 'MERCEARIA\nESSENCIAL',
        higiene: 'HIGIENE E\nLIMPEZA',
        biscoitos: 'LANCHES E\nBISCOITOS',
        sucos: 'BEBIDAS',
        carne: 'MERCEARIA\nPREMIUM',
        padaria: 'PADARIA',
        iogurte: 'LATICÍNIOS',
        congelados: 'CARNES E AVES',
        sorvetes: 'SORVETERIA',
      };
      const labelText = labels[shelf.id].replace(/\n/g,' ') + (shelf.unlocked ? '' : ' · 🔒');
      const label = this.add.text(shelf.rect.x+shelf.rect.width/2,shelf.rect.y-5,labelText,{
        fontFamily:'Arial, sans-serif',fontSize:'9px',fontStyle:'bold',color:shelf.unlocked?'#fff8e8':'#f2d6a7',align:'center',
        backgroundColor:shelf.unlocked?'#36585a':'#554537',padding:{x:4,y:3},wordWrap:{width:shelf.rect.width-12},resolution:2,
      }).setOrigin(.5,1).setDepth(6);
      this.shelfLockLabels.push(label);
    }
  }

  private drawShelfFixture(g: Phaser.GameObjects.Graphics, shelf: ShelfProduct): void {
    const { x, y, width: w, height: h } = shelf.rect;
    if (['padaria', 'iogurte', 'sorvetes'].includes(shelf.id)) {
      this.drawSpecialShelfFixture(g, shelf);
      return;
    }
    const palettes: Record<string, number[]> = {
      congelados: [0xc45b53,0x9f3f3a,0xe3b18c,0x734b42],
      biscoitos: [0xd39a4d, 0xc45e42, 0x6e9b57, 0xe1bd60],
      sucos: [0x4e9cb7, 0xe2a54d, 0x70a55c, 0x9a6ab2],
      frutas: [0xc64e3e, 0xe2aa3b, 0x6b9c4e, 0x83ae56],
      carne: [0x5b392c, 0x9a6a3e, 0x566f48, 0xc28b51],
      arroz: [0xe5d8b7, 0xd3b97c, 0x8fba9a, 0xc4a66d],
      higiene: [0x6b9fce, 0x82b5c8, 0xf0d9a0, 0x9b8cc5],
    };
    const colors = palettes[shelf.id] ?? palettes.biscoitos;

    this.rect(g, x - 2, y + h - 2, w + 4, 6, 0x573d2b, 0.55);
    this.rect(g, x, y, w, h, 0x543b2b);
    this.rect(g, x + 3, y + 3, w - 6, h - 6, 0xb67b42);
    this.rect(g, x + 5, y + 5, w - 10, h - 10, shelf.id === 'frutas' ? 0x60432e : 0x6b5742);

    if (!shelf.unlocked) {
      // A estrutura continua visível, mas sem produtos até a categoria ser comprada.
      this.rect(g, x + 7, y + 8, w - 14, h - 15, 0x55483c, 0.82);
      this.rect(g, x + 7, y + 8, w - 14, 3, 0xc49a64, 0.7);
      this.rect(g, x + 7, y + h - 10, w - 14, 3, 0xc49a64, 0.7);
      return;
    }

    const rowCount = h < 52 ? 2 : 3;
    const usableH = h - 14;
    for (let row = 0; row < rowCount; row += 1) {
      const rowY = y + 8 + row * (usableH / rowCount);
      this.rect(g, x + 5, rowY + usableH / rowCount - 3, w - 10, 3, 0xdda65d);
      const count = shelf.id === 'frutas' ? 8 : 10;
      for (let col = 0; col < count; col += 1) {
        if(col>=Math.min(count,Math.ceil(shelf.products[row%3].stock/2)))continue;
        const cellW = (w - 18) / count;
        const itemX = x + 8 + col * cellW;
        const color = colors[(col + row * 2) % colors.length];
        if (shelf.id === 'frutas') {
          this.rect(g, itemX + 1, rowY + 1 + (col % 2), Math.max(5, cellW - 2), Math.max(6, usableH / rowCount - 7), color);
          this.rect(g, itemX + 2, rowY + 2, 2, 2, 0xf0d18f, 0.7);
        } else {
          const itemH = Math.max(8, usableH / rowCount - 6);
          this.rect(g, itemX + 1, rowY + 1, Math.max(4, cellW - 2), itemH, color);
          this.rect(g, itemX + 2, rowY + 3, Math.max(2, cellW - 5), 2, 0xf3e7c8, 0.8);
          this.rect(g, itemX + 2, rowY + itemH - 2, Math.max(2, cellW - 5), 2, 0x41382f, 0.45);
        }
      }
    }
    this.rect(g, x + 2, y + 2, w - 4, 3, 0xf0c77f);
    this.rect(g, x + 2, y + h - 4, w - 4, 3, 0x71472e);
    this.rect(g, x + 2, y + 2, 3, h - 4, 0x71472e);
    this.rect(g, x + w - 5, y + 2, 3, h - 4, 0x71472e);
  }

  private drawSpecialShelfFixture(g: Phaser.GameObjects.Graphics, shelf: ShelfProduct): void {
    const { x, y, width: w, height: h } = shelf.rect;
    const palettes: Record<string, number[]> = {
      padaria: [0xd99a4d, 0xe8bd75, 0xc87a3d],
      iogurte: [0x70b5d6, 0xf0e6cf, 0x86bd79, 0xc77fa5],
      congelados: [0xc45b53, 0x9f3f3a, 0xe3b18c, 0x734b42],
      sorvetes: [0xf0a2b5, 0xe4c36a, 0x88b7dd, 0xb59ad8],
    };
    const palette = palettes[shelf.id] ?? palettes.padaria;
    const base = shelf.id === 'padaria' ? 0x8b512e : shelf.id === 'sorvetes' ? 0x327a9b : shelf.id === 'congelados' ? 0x6d3940 : 0x456b7b;

    // A estrutura de cada setor é desenhada novamente por cima do móvel decorativo,
    // permitindo que o setor permaneça vazio enquanto sua melhoria estiver bloqueada.
    this.rect(g, x - 1, y - 1, w + 2, h + 2, 0x263746);
    this.rect(g, x + 2, y + 2, w - 4, h - 4, base);
    this.rect(g, x + 5, y + 5, w - 10, h - 10, shelf.unlocked ? (shelf.id === 'congelados' ? 0xe6c4b3 : 0xd6e4df) : 0x4a5154);

    if (!shelf.unlocked) {
      this.rect(g, x + 5, y + 5, w - 10, h - 10, 0x303a3b, 0.9);
      this.outline(g, x + 2, y + 2, w - 4, h - 4, 0xb18b55, 0.9);
      return;
    }

    if (shelf.id === 'congelados') {
      // Seis bandejas distribuídas dentro da altura real do freezer.
      // O espaçamento proporcional evita que a última fileira ultrapasse a moldura.
      const rows = 6;
      const innerTop = y + 8;
      const innerBottom = y + h - 8;
      const rowStep = (innerBottom - innerTop) / rows;
      const productHeight = Math.min(21, rowStep - 7);
      const columnWidth = (w - 16) / 2;

      for (let row = 0; row < rows; row += 1) {
        const slotY = innerTop + row * rowStep;
        const productY = slotY + 2;
        this.rect(g, x + 6, slotY + rowStep - 3, w - 12, 2, 0x75464a);
        for (let col = 0; col < 2; col += 1) {
          const color = palette[(row + col) % palette.length];
          const itemX = x + 8 + col * columnWidth;
          this.rect(g, itemX, productY, Math.min(11, columnWidth - 2), productHeight, color);
          this.rect(g, itemX + 2, productY + 4, 4, 3, 0xf4f1e8, 0.85);
        }
      }
    } else {
      const rowCount = 3;
      const columns = shelf.id === 'padaria' ? 4 : shelf.id === 'sorvetes' ? 5 : 6;
      const innerW = w - 16;
      const innerH = h - 17;
      for (let row = 0; row < rowCount; row += 1) {
        const rowY = y + 8 + row * (innerH / rowCount);
        this.rect(g, x + 6, rowY + innerH / rowCount - 2, w - 12, 2, shelf.id === 'padaria' ? 0x9c6639 : 0x4e8191);
        for (let col = 0; col < columns; col += 1) {
          if(col>=Math.min(columns,Math.ceil(shelf.products[row%3].stock/3)))continue;
          const cellW = innerW / columns;
          const itemX = x + 8 + col * cellW;
          const color = palette[(row * 2 + col) % palette.length];
          if (shelf.id === 'padaria') {
            this.rect(g, itemX + 1, rowY + 2, Math.max(7, cellW - 3), 7, color);
            this.rect(g, itemX + 3, rowY + 3, Math.max(3, cellW - 7), 2, 0xf4d59b, 0.8);
          } else {
            const itemH = Math.max(10, innerH / rowCount - 5);
            this.rect(g, itemX + 1, rowY + 1, Math.max(5, cellW - 2), itemH, color);
            this.rect(g, itemX + 2, rowY + 3, Math.max(2, cellW - 5), 2, 0xf6f0df, 0.85);
            if (shelf.id === 'sorvetes') this.rect(g, itemX + 2, rowY + itemH - 3, 2, 5, 0xf2e8d4);
          }
        }
      }
    }
    this.outline(g, x + 2, y + 2, w - 4, h - 4, shelf.id === 'padaria' ? 0xf1c27c : 0xa8d8df, 0.95);
  }


  private rect(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, h: number, color: number, alpha = 1): void {
    g.fillStyle(color, alpha);
    g.fillRect(MAP_ORIGIN + x, MAP_ORIGIN + y, w, h);
  }

  private outline(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, h: number, color: number, alpha = 1): void {
    g.lineStyle(1, color, alpha);
    g.strokeRect(MAP_ORIGIN + x, MAP_ORIGIN + y, w, h);
  }

  private drawSelection(): void {
    if (!this.selectionGraphics) return;
    this.selectionGraphics.clear();
    const shelf = this.market.getShelf(this.selectedShelfId);
    if (!shelf) return;
    this.selectionGraphics.lineStyle(3, 0xffb629, 1);
    this.selectionGraphics.strokeRect(
      MAP_ORIGIN + shelf.rect.x - 2,
      MAP_ORIGIN + shelf.rect.y - 2,
      shelf.rect.width + 4,
      shelf.rect.height + 4,
    );
    this.selectionGraphics.fillStyle(0xffb629, 0.09);
    this.selectionGraphics.fillRect(MAP_ORIGIN + shelf.rect.x, MAP_ORIGIN + shelf.rect.y, shelf.rect.width, shelf.rect.height);
  }

  // ---------------------------------------------------------------------------
  // Caixas: o modelo enviado mostra a operadora sentada atrás do balcão.
  // ---------------------------------------------------------------------------

  private createCheckoutLaneVisual(laneIndex:number):void {
    const c=CHECKOUTS[laneIndex];if(!c)return;
    const g=this.add.graphics(); const r=c.rect;
    this.rect(g,r.x,r.y,r.width,26,0x263f44);this.rect(g,r.x+2,r.y+2,r.width-4,18,0x7f9290);this.rect(g,r.x+4,r.y+4,40,14,0x465d5f);this.rect(g,r.x+45,r.y+4,25,14,0xb8c6bb);
    const actor=this.add.sprite(c.cashierX+13,c.cashierY,'cashier').setOrigin(.5,1).setScale(.66);
    const terminal=this.add.image(c.cashierX-10,c.cashierY-23,'terminal').setDisplaySize(19,18);
    const parcel=this.add.image(c.cashierX-24,c.cashierY-26,'parcel').setDisplaySize(12,10).setVisible(false);
    const label=this.add.text(c.cashierX,399,`CAIXA ${laneIndex+1}`,{fontFamily:'Arial',fontSize:'9px',fontStyle:'bold',color:'#fff6dc',backgroundColor:'#36585a',padding:{x:4,y:2}}).setOrigin(.5);
    const light=this.add.circle(c.cashierX+30,399,3,0x71817b).setStrokeStyle(1,0x243b35);
    const visual=this.add.container(0,0,[g,actor,terminal,parcel,label,light]).setDepth(475);
    this.cashierActors.push(actor);this.scannerParcels.push(parcel);this.cashierLights.push(light);this.cashierVisuals.push(visual);
  }

  private onMarketOpened(): void {
    this.daySpawnTarget = Phaser.Math.Between(NPC_SPAWN.minPerDay, NPC_SPAWN.maxPerDay);
    this.daySpawned = 0;
    this.spawnTimer = Phaser.Math.FloatBetween(NPC_SPAWN.firstDelayMin, NPC_SPAWN.firstDelayMax);
    this.market.addLog(`Meta aleatória do dia: ${this.daySpawnTarget} clientes, distribuídos ao longo do expediente.`);
  }

  private resetSimulation(): void {
    for (const customer of [...this.customers]) this.removeCustomer(customer);
    this.customers.splice(0, this.customers.length);
    if(this.worker){this.worker.sprite.destroy();this.worker.parcel.destroy();this.worker=null;}
    this.laneQueues = [[]];
    this.dialogueCooldown = 0;
    this.spawnTimer = 0;
    this.daySpawnTarget = 0;
    this.daySpawned = 0;
    this.nextCustomerId = 1;
    this.nextNpcIndex = 0;
    this.syncLanes();
    this.selectedShelfId = 'arroz';
    this.refreshShelfGraphics();
    this.drawSelection();
    this.game.events.emit('shelf-selected', this.selectedShelfId);
    this.game.events.emit('refresh-ui');
  }

  private syncLanes(): void {
    while (this.laneQueues.length < this.market.checkoutLanes) this.laneQueues.push([]);
    while (this.cashierVisuals.length < this.market.checkoutLanes) this.createCheckoutLaneVisual(this.cashierVisuals.length);
    this.cashierVisuals.forEach((visual, index) => visual.setVisible(index < this.market.checkoutLanes));
  }

  private createBasketVisual(x:number,y:number): Phaser.GameObjects.Image {
    return this.add.image(x,y,'basket_0').setOrigin(.5,.12).setDisplaySize(19,16).setVisible(false);
  }

  private updateWorker(dt:number):void {
    if(!this.market.stockerHired)return;
    if(!this.worker){this.worker={sprite:this.add.sprite(STOCK_DOOR.x,STOCK_DOOR.y,'stocker').setOrigin(.5,1).setScale(.66),parcel:this.add.image(STOCK_DOOR.x,STOCK_DOOR.y,'parcel').setDisplaySize(15,13).setVisible(false),x:STOCK_DOOR.x,y:STOCK_DOOR.y,path:[],index:0,job:null,phase:'idle',timer:0};}
    const w=this.worker;
    if(this.market.phase!=='open'&&this.market.phase!=='closing'){
      w.phase='idle';w.job=null;w.path=[];w.index=0;w.x=STOCK_DOOR.x;w.y=STOCK_DOOR.y;w.parcel.setVisible(false);
    }else if(w.phase==='idle'&&this.market.phase==='open'){
      w.timer-=dt;
      if(w.timer<=0){w.timer=2;const p=this.market.getAvailableItems().filter(p=>p.stock<=8&&p.reserve>0).sort((a,b)=>a.stock-b.stock)[0];
        if(p){const shelf=this.market.getShelfForItem(p.id)!;const path=this.navigation.findPath({x:w.x,y:w.y},shelf.target);if(path.length){w.path=path;w.index=0;w.job=p.id;w.phase='out';w.parcel.setVisible(true);}}
      }
    }
    let moving=false;let remaining=60*dt;
    while(w.index<w.path.length&&remaining>0){const p=w.path[w.index];const dx=p.x-w.x,dy=p.y-w.y,d=Math.hypot(dx,dy);if(d<.01){w.index++;continue;}const step=Math.min(remaining,d);w.x+=dx/d*step;w.y+=dy/d*step;remaining-=step;moving=true;if(Math.abs(dx)>.1)w.sprite.setFlipX(dx<0);if(step===d)w.index++;}
    if(w.phase==='out'&&w.index>=w.path.length){if(w.job)this.market.transferReserve(w.job,12);w.job=null;w.parcel.setVisible(false);w.phase='back';w.path=this.navigation.findPath({x:w.x,y:w.y},STOCK_DOOR);w.index=0;}
    else if(w.phase==='back'&&w.index>=w.path.length){w.phase='idle';w.timer=1;}
    if(moving&&!this.reducedMotion){if(!w.sprite.anims.isPlaying)w.sprite.play('stocker-walk');}else if(w.sprite.anims.isPlaying){w.sprite.stop();w.sprite.setTexture('stocker');}
    w.sprite.setPosition(w.x,w.y).setDepth(w.y);w.parcel.setPosition(w.x+(w.sprite.flipX?-12:12),w.y-17).setDepth(w.y+1);
  }

  private spawnCustomer(): boolean {
    const spawnPoint = ENTRANCE_SPAWNS[(this.nextCustomerId - 1) % ENTRANCE_SPAWNS.length];
    const availableProducts = this.market.getAvailableItems();
    const shuffled = Phaser.Utils.Array.Shuffle([...availableProducts]);
    const interestCount = Phaser.Math.Between(3, Math.min(8, availableProducts.length));
    const interests = shuffled.slice(0, interestCount).map((product: MarketItem) => product.id);
    const key = NPC_KEYS[this.nextNpcIndex % NPC_KEYS.length];
    this.nextNpcIndex += 1;

    const sprite = this.add.sprite(MAP_ORIGIN + spawnPoint.x, MAP_ORIGIN + spawnPoint.y, key)
      .setOrigin(0.5, 1).setScale(NPC_SCALE).setDepth(MAP_ORIGIN + ENTRANCE.y);
    const pickupPoint = BASKET_PICKUP_POINTS[(this.nextCustomerId - 1) % BASKET_PICKUP_POINTS.length];
    const customer: Customer = {
      id: this.nextCustomerId++,
      sprite,
      key,
      bubble: null,
      basket: this.createBasketVisual(spawnPoint.x + 10, spawnPoint.y - 7),
      basketItems: [],
      browseTimer: 0,
      shadow: this.add.ellipse(MAP_ORIGIN + spawnPoint.x, MAP_ORIGIN + spawnPoint.y, 16, 6, 0x3d3429, .24).setDepth(MAP_ORIGIN + spawnPoint.y - 1),
      x: spawnPoint.x,
      y: spawnPoint.y,
      path: [],
      pathIndex: 0,
      speed: Phaser.Math.FloatBetween(34, 43),
      state: 'gettingBasket',
      interests,
      interestIndex: 0,
      budget: Phaser.Math.FloatBetween(34, 92),
      threshold: Phaser.Math.FloatBetween(5.5, 15.5),
      basketTotal: 0,
      basketCount: 0,
      laneIndex: -1,
      waitTimer: 0,
      serviceTimer: 0,
      serviceStarted: false,
      arrived: false,
      queueSlotIndex: 0,
      destination: { ...pickupPoint },
      walkPhase: 0,
      stuckTimer: 0,
      recoveryAttempts: 0,
    };
    this.customers.push(customer);
    this.showReaction(customer, 'Vou pegar uma cesta!', '#216b4e', true);
    if (!this.setPath(customer, pickupPoint)) {
      customer.basket.setVisible(true);
      customer.state = 'shopping';
      this.moveToShelf(customer);
    }
    return true;
  }

  private moveToShelf(customer: Customer): void {
    const productId = customer.interests[customer.interestIndex];
    const shelf = this.market.getShelfForItem(productId);
    if (!shelf || !shelf.unlocked) { this.advanceInterest(customer); return; }

    // Cada SKU possui sua própria decisão, mas o destino é uma posição livre
    // na frente do setor. Testa as três aproximações e escolhe a primeira rota válida.
    const approachOffsets = shelf.rect.width <= 50 ? [-8, 0, 8] : shelf.rect.width <= 90 ? [-12, 0, 12] : [-30, 0, 30];
    const preferred = (customer.id + customer.interestIndex) % approachOffsets.length;
    const orderedOffsets = [...approachOffsets.slice(preferred), ...approachOffsets.slice(0, preferred)];
    for (const offset of orderedOffsets) {
      if (this.setPath(customer, { x: shelf.target.x + offset, y: shelf.target.y })) return;
    }

    // Sem rota segura para este setor, pula somente este produto; não deixa o NPC preso.
    this.market.addLog(`Rota indisponível para ${shelf.name}; cliente seguiu para o próximo item.`);
    this.advanceInterest(customer);
  }

  private evaluateShelf(customer: Customer): void {
    const productId = customer.interests[customer.interestIndex];
    const product = this.market.getItem(productId);
    const shelf = this.market.getShelfForItem(productId);
    if (!product || !shelf || !shelf.unlocked) { this.advanceInterest(customer); return; }

    const utility = (product.need / Math.max(0.1, product.price)) * shelf.elasticity;
    const affordable = customer.budget >= product.price;
    const useful = utility >= customer.threshold;
    const accepted = product.stock > 0 && affordable && useful;

    if (accepted) {
      product.stock -= 1;
      customer.budget -= product.price;
      customer.basketTotal += product.price;
      customer.basketCount += 1;
      customer.basketItems.push(product.id);
      customer.basket.setTexture(`basket_${Math.min(4,customer.basketCount)}`);
      this.showReaction(customer, ['Boa escolha!','Vou levar!','Achei!'][customer.id%3], '#216b4e');
    } else {
      const reaction = product.stock <= 0 ? 'Acabou!' : (!affordable ? 'Sem orçamento' : 'Está caro!');
      this.showReaction(customer, reaction, '#d34b45');
    }
    this.advanceInterest(customer);
  }

  private advanceInterest(customer: Customer): void {
    customer.interestIndex += 1;
    if (customer.interestIndex < customer.interests.length) this.moveToShelf(customer);
    else this.goToCheckoutOrExit(customer);
  }

  private goToCheckoutOrExit(customer: Customer): void {
    if (customer.basketCount === 0) {
      this.beginLeaving(customer);
      return;
    }
    this.enqueue(customer);
  }

  private enqueue(customer: Customer): void {
    this.syncLanes();
    let selectedLane = 0;
    for (let i = 1; i < this.laneQueues.length; i += 1) {
      if (this.laneQueues[i].length < this.laneQueues[selectedLane].length) selectedLane = i;
    }
    if(this.laneQueues[selectedLane].length>=QUEUE_CAPACITY){this.market.registerLostCustomer();this.showReaction(customer,'Fila cheia!', '#a43e39');this.beginLeaving(customer);return;}
    this.showReaction(customer, 'Hora de pagar!', '#395773', true);
    customer.state = 'queue';
    customer.queueSlotIndex = -1;
    customer.laneIndex = selectedLane;
    customer.waitTimer = 0;
    this.laneQueues[selectedLane].push(customer);
    this.repositionLane(selectedLane);
  }

  private queuePosition(laneIndex:number,index:number):Point2D {return queuePoint(laneIndex,index);}

  private repositionLane(laneIndex: number): void {
    const queue = this.laneQueues[laneIndex];
    for (let index = 0; index < queue.length;) {
      const customer = queue[index];
      if (customer.queueSlotIndex === index && (customer.arrived || customer.pathIndex < customer.path.length) && customer.state === 'queue') { index += 1; continue; }
      customer.queueSlotIndex = index;
      if (!this.setPath(customer, this.queuePosition(laneIndex, index))) {
        // Destinos de fila são pré-validados; esta proteção evita travamento caso o mapa mude.
        queue.splice(index, 1);
        this.market.registerLostCustomer();
        this.showReaction(customer, 'Fila demorada!', '#a43e39');
        this.beginLeaving(customer);
        continue;
      }
      index += 1;
    }
  }

  private processQueues(dt: number): void {
    for (let laneIndex = 0; laneIndex < this.laneQueues.length; laneIndex += 1) {
      const queue = this.laneQueues[laneIndex];
      for (let index = queue.length - 1; index >= 0; index -= 1) {
        const customer = queue[index];
        customer.waitTimer += dt;
        if (customer.waitTimer > this.queueToleranceSeconds && !(index === 0 && customer.serviceStarted)) {
          queue.splice(index, 1);
          this.market.registerLostCustomer();
          this.market.addLog('Um cliente desistiu após esperar muito na fila.');
          this.showReaction(customer, 'Fila demorada!', '#a43e39');
          this.beginLeaving(customer);
          this.repositionLane(laneIndex);
        }
      }

      const first = queue[0];
      if (!first || !first.arrived) continue;
      if (first.basketCount === 0) {
        queue.shift(); this.beginLeaving(first); this.repositionLane(laneIndex); continue;
      }
      if (!first.serviceStarted) {
        first.serviceStarted = true;
        this.showReaction(first, 'Pagando...', '#395773');
        first.serviceTimer = Math.max(1.8, first.basketCount * 1.7);
      }
      first.serviceTimer -= dt;
      if (first.serviceTimer <= 0) {
        this.market.addSale(first.basketTotal);
        this.market.addLog(`Compra finalizada: ¤ ${this.market.money(first.basketTotal)}.`);
        first.basketItems = []; // Venda concluída: não devolver mercadoria.
        this.showReaction(first, 'Obrigado! Até logo!', '#216b4e');
        queue.shift();
        this.beginLeaving(first);
        this.repositionLane(laneIndex);
      }
    }
  }

  private beginLeaving(customer: Customer): void {
    if (customer.state === 'leaving'||customer.state==='returningBasket') return;
    for (const id of customer.basketItems) {
      const product = this.market.getItem(id);
      if(product){if(product.stock<product.maxStock)product.stock++;else product.reserve++;}
    }
    customer.basketItems = [];
    customer.basket.setTexture('basket_0');customer.laneIndex=-1;
    customer.state='returningBasket';
    if(!this.setPath(customer,BASKET_PICKUP_POINTS[customer.id%BASKET_PICKUP_POINTS.length]))this.exitCustomer(customer);
  }
  private exitCustomer(customer:Customer):void {
    customer.basket.setVisible(false);customer.state='leaving';
    if(!this.setPath(customer,ENTRANCE))this.removeCustomer(customer);
  }

  private setPath(customer: Customer, destination: Point2D): boolean {
    const path = this.navigation.findPath({ x: customer.x, y: customer.y }, destination);
    if (!path.length) return false;
    customer.destination = { ...path[path.length - 1] };
    customer.path = path;
    customer.pathIndex = 0;
    customer.arrived = false;
    customer.browseTimer = 0;
    customer.recoveryAttempts = 0;
    customer.stuckTimer = 0;
    return true;
  }

  private recoverStuckCustomer(customer: Customer): void {
    customer.stuckTimer = 0;
    if (customer.state === 'gettingBasket') {
      customer.basket.setVisible(true);
      customer.state = 'shopping';
      this.moveToShelf(customer);
      return;
    }
    if (customer.state === 'shopping') {
      this.market.addLog('Um cliente encontrou um corredor bloqueado e pulou para o próximo produto.');
      this.advanceInterest(customer);
      return;
    }
    if (customer.state === 'queue') {
      const laneIndex = customer.laneIndex;
      const queue = this.laneQueues[laneIndex];
      if (queue) {
        const index = queue.indexOf(customer);
        if (index >= 0) queue.splice(index, 1);
      }
      this.market.registerLostCustomer();
      this.showReaction(customer, 'Fila demorada!', '#a43e39');
      this.beginLeaving(customer);
      if (laneIndex >= 0) this.repositionLane(laneIndex);
      return;
    }
    if(customer.state==='returningBasket'){this.exitCustomer(customer);return;}
    this.removeCustomer(customer);
  }

  private moveCustomers(dt: number): void {
    for (const customer of [...this.customers]) {
      if (customer.pathIndex >= customer.path.length) {
        this.poseCustomer(customer, false, dt);
        if (!customer.arrived) {
          customer.arrived = true;
          if (customer.state === 'gettingBasket') {
            customer.basket.setVisible(true);
            customer.state = 'shopping';
            this.showReaction(customer, 'Agora sim!', '#216b4e', true);
            this.moveToShelf(customer);
            continue;
          }
          if(customer.state==='returningBasket'){this.exitCustomer(customer);continue;}
          if (customer.state === 'shopping') customer.browseTimer = Phaser.Math.FloatBetween(1.2, 2.8);
          else if (customer.state === 'leaving') { this.removeCustomer(customer); continue; }
        }
        if (customer.state === 'shopping' && customer.arrived) {
          customer.browseTimer -= dt;
          if (customer.browseTimer <= 0) this.evaluateShelf(customer);
        }
        continue;
      }

      const previousX = customer.x;
      let distanceLeft = customer.speed * dt;
      let movedThisFrame = 0;
      let iterations = 0;
      while (customer.pathIndex < customer.path.length && distanceLeft > 0.01 && iterations < 12) {
        iterations += 1;
        const point = customer.path[customer.pathIndex];
        const dx = point.x - customer.x;
        const dy = point.y - customer.y;
        const distance = Math.hypot(dx, dy);
        if (distance <= 0.8) {
          customer.x = point.x;
          customer.y = point.y;
          customer.pathIndex += 1;
          continue;
        }

        const step = Math.min(distanceLeft, distance, 2.8);
        const direction = { x: dx / distance, y: dy / distance };
        const perpendicular = { x: -direction.y, y: direction.x };
        const candidates = [
          { x: customer.x + direction.x * step, y: customer.y + direction.y * step, penalty: 0 },
          { x: customer.x + (direction.x + perpendicular.x * 0.9) * step * 0.72, y: customer.y + (direction.y + perpendicular.y * 0.9) * step * 0.72, penalty: 1.4 },
          { x: customer.x + (direction.x - perpendicular.x * 0.9) * step * 0.72, y: customer.y + (direction.y - perpendicular.y * 0.9) * step * 0.72, penalty: 1.4 },
        ];

        let chosen: { x: number; y: number; score: number } | null = null;
        for (const candidate of candidates) {
          if (!this.navigation.isWalkablePoint(candidate)) continue;
          const remaining = Math.hypot(point.x - candidate.x, point.y - candidate.y);
          const score = remaining + candidate.penalty;
          if (!chosen || score < chosen.score) chosen = { ...candidate, score };
        }

        // NPCs atravessam uns aos outros; apenas obstáculos fixos do cenário bloqueiam o caminho.
        if (!chosen) {
          // Se um obstáculo fixo bloquear o próximo passo, tenta novamente no próximo frame.
          break;
        }
        const moved = Math.hypot(chosen.x - customer.x, chosen.y - customer.y);
        movedThisFrame += moved;
        customer.walkPhase += moved * 0.09;
        customer.x = chosen.x;
        customer.y = chosen.y;
        distanceLeft = Math.max(0, distanceLeft - moved);
      }

      if (Math.abs(customer.x-previousX)>0.2) customer.sprite.setFlipX(customer.x<previousX);
      this.poseCustomer(customer,movedThisFrame>0.05,dt);

      if (customer.pathIndex < customer.path.length) {
        customer.stuckTimer = movedThisFrame > 0.05 ? 0 : customer.stuckTimer + dt;
        if (customer.stuckTimer >= 1.25) {
          const attempts = customer.recoveryAttempts + 1;
          if (attempts >= 3 || !this.setPath(customer, customer.destination)) this.recoverStuckCustomer(customer);
          else customer.recoveryAttempts = attempts;
          continue;
        }
      } else {
        customer.stuckTimer = 0;
        customer.recoveryAttempts = 0;
      }


    }
  }

  private poseCustomer(customer: Customer, moving: boolean, dt: number): void {
    const sprite = customer.sprite;
    if (moving && !this.reducedMotion) {
      if (!sprite.anims.isPlaying) sprite.play(`${customer.key}-walk`);
      sprite.setScale(NPC_SCALE * 4.6);
      sprite.setRotation(0);
    } else {
      if (sprite.anims.isPlaying) sprite.stop();
      if (sprite.texture.key !== customer.key) sprite.setTexture(customer.key);
      customer.walkPhase += dt * .35;
      const breathe = this.reducedMotion ? 0 : Math.sin(customer.walkPhase) * .008;
      sprite.setScale(NPC_SCALE, NPC_SCALE * (1 + breathe));
      sprite.setRotation(!this.reducedMotion && customer.state === 'shopping' ? Math.sin(customer.walkPhase) * .035 : 0);
    }
    sprite.setPosition(MAP_ORIGIN + customer.x, MAP_ORIGIN + customer.y).setDepth(MAP_ORIGIN + customer.y);
    customer.shadow.setPosition(sprite.x, sprite.y - 1).setDepth(sprite.depth - 1);

    const basketOffsetX = sprite.flipX ? -10 : 10;
    const basketBob = moving && !this.reducedMotion ? Math.sin(customer.walkPhase * 4) * 1.2 : 0;
    customer.basket.setPosition(sprite.x + basketOffsetX, sprite.y - 20 + basketBob).setDepth(sprite.depth + 1);

    if (customer.bubble) customer.bubble.setPosition(Phaser.Math.Clamp(sprite.x, 32, MAP_WIDTH-32), sprite.y - 43);
  }

  private clearBubble(customer: Customer): void {
    if (!customer.bubble) return;
    this.tweens.killTweensOf(customer.bubble);
    customer.bubble.destroy(); customer.bubble=null;
  }

  private removeCustomer(customer: Customer): void {
    const index = this.customers.indexOf(customer);
    if (index >= 0) this.customers.splice(index, 1);
    this.clearBubble(customer); customer.basket.destroy(); customer.shadow.destroy(); customer.sprite.destroy();
  }

  private showReaction(customer: Customer, message: string, color: string, optional = false): void {
    if (!this.dialoguesEnabled || this.dialogueCooldown > 0 || (optional && customer.id%3!==1)) return;
    if (this.customers.filter(c=>c.bubble).length>=3 && !customer.bubble) return;
    this.clearBubble(customer);
    this.dialogueCooldown = .3;
    const text = this.add.text(Phaser.Math.Clamp(MAP_ORIGIN+customer.x,32,MAP_WIDTH-32), MAP_ORIGIN+customer.y-43, message, {
      fontFamily:'Arial, sans-serif', fontSize:'11px', color, fontStyle:'bold', backgroundColor:'#fff9e9', padding:{x:5,y:3}, resolution:2,
    }).setOrigin(.5,1).setDepth(1100);
    customer.bubble=text;
    this.tweens.add({targets:text,alpha:0,delay:900,duration:300,onComplete:()=>{if(customer.bubble===text) customer.bubble=null; text.destroy();}});
  }
}
