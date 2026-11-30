import assert from 'node:assert/strict';
import { build } from 'esbuild';
// O simulador lógico roda sem navegador; Phaser é substituído apenas na camada visual.
const stub = `
class Visual {
  constructor(x=0,y=0,key=''){this.x=x;this.y=y;this.width=175;this.height=276;this.depth=0;this.texture={key};this.anims={isPlaying:false};}
  setPosition(x,y){this.x=x;this.y=y;return this;} setDepth(d){this.depth=d;return this;}
  play(){this.anims.isPlaying=true;return this;} stop(){this.anims.isPlaying=false;return this;} setTexture(key){this.texture={key};return this;}
  destroy(){} }
for (const name of ['setOrigin','setScale','setRotation','setFlipX','setVisible','setFillStyle','setStrokeStyle','setAlpha','setDisplaySize','add','clear','fillStyle','fillRect','lineStyle','strokeRect','setClosePath']) Visual.prototype[name]=function(){return this;};
class Scene {constructor(){this.add={}; for(const n of ['sprite','image','text','ellipse','circle','container','graphics','rectangle','arc'])this.add[n]=(...args)=>new Visual(...args);this.game={events:{emit(){},on(){}}};this.tweens={add(){},killTweensOf(){}};}}
let seed=123456;function random(){seed=(1664525*seed+1013904223)>>>0;return seed/4294967296;}
export default {Scene,Math:{Between:(a,b)=>Math.floor(a+random()*(b-a+1)),FloatBetween:(a,b)=>a+random()*(b-a),Clamp:(x,a,b)=>Math.max(a,Math.min(x,b))},Utils:{Array:{Shuffle:a=>{for(let i=a.length-1;i>0;i--){let j=Math.floor(random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}}}};`;
const bundle = await build({stdin:{contents:`export {MarketManager} from './src/systems/economy/MarketManager.ts'; export {AStarGrid} from './src/systems/navigation/AStarGrid.ts'; export {MarketScene} from './src/game/scenes/MarketScene.ts'; export * from './src/game/layout.ts';`,resolveDir:process.cwd()},bundle:true,write:false,format:'esm',platform:'node',plugins:[{name:'visual-stub',setup(b){b.onResolve({filter:/^phaser$/},()=>({path:'phaser',namespace:'stub'}));b.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:stub,loader:'js'}));}}]});
globalThis.window={matchMedia:()=>({matches:false})};
const {MarketManager,AStarGrid,MarketScene,ENTRANCE,SPAWNS,BASKETS,STOCK_DOOR,CHECKOUTS,queuePoint,QUEUE_CAPACITY}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const m=new MarketManager();const g=new AStarGrid();
assert.equal(m.shelves.length,10); assert.equal(m.shelves.flatMap(s=>s.products).length,30);
for(const s of m.shelves){const path=g.findPath(ENTRANCE,s.target);assert.ok(path.length,s.id);assert.ok(path.every(p=>g.isWalkablePoint(p)),s.id);}
assert.equal(m.restock('arroz',NaN).ok,false);assert.equal(m.restock('arroz',1.5).ok,false);assert.equal(m.restock('arroz',-1).ok,false);
assert.equal(m.restock('arroz',3).ok,true);assert.equal(m.getItem('arroz').stock,21);assert.equal(m.updatePrice('arroz',0.001),false);assert.equal(m.updatePrice('arroz',6),true);m.restart();assert.equal(m.getItem('arroz').price,5.5);
for(const p of [...SPAWNS,...BASKETS,STOCK_DOOR,...CHECKOUTS.map(c=>c.service)])assert.ok(g.isWalkablePoint(p),JSON.stringify(p));
for(let lane=0;lane<2;lane++)for(let i=0;i<QUEUE_CAPACITY;i++){const p=queuePoint(lane,i);assert.ok(g.isWalkablePoint(p),JSON.stringify(p));assert.ok(g.findPath(ENTRANCE,p).length);}
for(const s of m.shelves){assert.ok(g.isWalkablePoint(s.target),s.id);assert.ok(g.findPath(STOCK_DOOR,s.target).length,s.id);}
assert.ok(m.unlockDepartment('bakery').ok);assert.ok(m.hireCashier().ok);
assert.equal(m.buyReserve('arroz',-1).ok,false);assert.equal(m.buyReserve('arroz',121).ok,false);
const cash=m.cash;assert.ok(m.buyReserve('arroz',20).ok);assert.ok(Math.abs(m.cash-(cash-56))<.001);assert.equal(m.getItem('arroz').reserve,20);assert.ok(m.hireStocker().ok);assert.equal(m.fixedCostsPerDay,360);
assert.ok(m.manualTransfer('arroz').ok);assert.equal(m.getItem('arroz').reserve,0);assert.equal(m.getItem('arroz').stock,38);
assert.ok(m.buyReserve('arroz',40).ok);m.getItem('arroz').stock=3;

const scene=new MarketScene(m);scene.setDialoguesEnabled(false);
for(let day=1;day<=3;day++){
  assert.ok(m.openMarket());scene.onMarketOpened();assert.equal(m.updatePrice('arroz',6),false);assert.equal(m.restock('arroz',1).ok,false);assert.equal(m.buyReserve('arroz',1).ok,false);assert.equal(m.manualTransfer('arroz').ok,false);
  let steps=0;while(['open','closing'].includes(m.phase)&&steps<40000){scene.update(steps*16.667,16.667);steps++;}
  assert.equal(m.phase,'report');if(day===1)assert.ok(m.getItem('arroz').reserve<40,'worker delivered reserve');assert.equal(scene.getActiveCustomerCount(),0);assert.equal(scene.getQueueLength(),0);assert.ok(m.report);assert.ok(scene.getDailySpawnProgress().spawned>=20);assert.ok(m.shelves.flatMap(s=>s.products).every(p=>p.stock>=0&&p.stock<=p.maxStock));
  console.log(`Dia ${day}: ${m.customersServed} compras, ${m.customersLost} desistências, ${scene.getDailySpawnProgress().spawned} clientes, saldo ${m.cash.toFixed(2)}`);
  if(day<3){assert.ok(m.nextDay());for(const s of m.shelves.filter(s=>s.unlocked))for(const p of s.products)if(p.stock<12)m.restock(p.id,12-p.stock);}
}
console.log('OK: economia, rotas das 10 gôndolas/26 posições de fila, compra e transferência de reserva, repositor, 3 dias completos e limites de estoque.');

// Abandono: mercadorias reservadas voltam à gôndola ou à reserva quando cheia.
const cancelMarket=new MarketManager();const cancelScene=new MarketScene(cancelMarket);cancelScene.setDialoguesEnabled(false);
assert.ok(cancelScene.spawnCustomer());const abandoned=cancelScene.customers[0];const arroz=cancelMarket.getItem('arroz');arroz.stock=40;arroz.reserve=2;abandoned.basketItems=['arroz'];abandoned.basketCount=1;cancelScene.beginLeaving(abandoned);assert.equal(arroz.stock,40);assert.equal(arroz.reserve,3);assert.equal(abandoned.state,'returningBasket');assert.equal(abandoned.basketItems.length,0);cancelScene.beginLeaving(abandoned);assert.equal(arroz.reserve,3);
const total=arroz.reserve+arroz.stock;assert.equal(cancelMarket.transferReserve('arroz',12),0);assert.equal(arroz.reserve+arroz.stock,total);
cancelMarket.restart();assert.equal(cancelMarket.getItem('arroz').reserve,0);assert.equal(cancelMarket.stockerHired,false);
console.log('OK: devolução sem duplicação, preservação de mercadoria e reinício da reserva.');
