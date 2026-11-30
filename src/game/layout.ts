export const MAP_WIDTH=768, MAP_HEIGHT=512;
export const ENTRANCE={x:384,y:480};
export const SPAWNS=[{x:360,y:480},{x:384,y:480},{x:408,y:480}];
export const BASKETS=[{x:334,y:450},{x:434,y:450}];
export const STOCK_ROOM={x:600,y:40,width:140,height:106};
export const STOCK_DOOR={x:670,y:160};
export const CHECKOUTS=[{cashierX:112,cashierY:467,service:{x:112,y:418},rect:{x:75,y:436,width:74,height:37}},{cashierX:656,cashierY:467,service:{x:656,y:418},rect:{x:619,y:436,width:74,height:37}}];
const shelf=(x:number,y:number,width:number,height:number)=>({rect:{x,y,width,height},target:{x:x+width/2,y:y+height+16}});
export const SHELF_LAYOUT:Record<string,ReturnType<typeof shelf>>={
 padaria:shelf(32,54,118,64), iogurte:shelf(174,54,118,64), congelados:shelf(316,54,118,64), sorvetes:shelf(458,54,118,64),
 frutas:shelf(64,188,164,64), arroz:shelf(302,188,164,64), higiene:shelf(540,188,164,64),
 biscoitos:shelf(64,304,164,64), sucos:shelf(302,304,164,64), carne:shelf(540,304,164,64)
};
export const OBSTACLES=[...Object.values(SHELF_LAYOUT).map(s=>s.rect),STOCK_ROOM,...CHECKOUTS.map(c=>c.rect),{x:312,y:426,width:44,height:12},{x:412,y:426,width:44,height:12}];
export const QUEUE_CAPACITY=13;
export function queuePoint(lane:number,index:number){if(index===0)return CHECKOUTS[lane].service;const n=index-1;return {x:lane===0?136+(n%6)*24:632-(n%6)*24,y:410-Math.floor(n/6)*20};}
