import {MAP_WIDTH,MAP_HEIGHT} from '../game/layout';
/** One transform controls the canvas and its native, accessible hit targets. */
export function setupViewport(){
 const viewport=document.getElementById('map-viewport')!,world=document.getElementById('game-container')!;
 let scale=1,min=1,x=0,y=0,initialized=false,lastW=0,lastH=0;
 const clamp=()=>{const w=viewport.clientWidth,h=viewport.clientHeight;const sw=MAP_WIDTH*scale,sh=MAP_HEIGHT*scale;x=sw<=w?(w-sw)/2:Math.min(0,Math.max(w-sw,x));y=sh<=h?(h-sh)/2:Math.min(0,Math.max(h-sh,y));world.style.transform=`translate(${x}px,${y}px) scale(${scale})`;};
 const resize=()=>{const w=viewport.clientWidth,h=viewport.clientHeight;if(!w||!h)return;const oldMin=min;min=Math.min(w/MAP_WIDTH,h/MAP_HEIGHT);if(!initialized){scale=w>=h?min:Math.min(h/MAP_HEIGHT,min*2.4);x=(w-MAP_WIDTH*scale)/2;y=(h-MAP_HEIGHT*scale)/2;initialized=true;}else{const cx=(lastW/2-x)/scale,cy=(lastH/2-y)/scale;scale=Math.max(min,Math.min(min*4,scale/oldMin*min));x=w/2-cx*scale;y=h/2-cy*scale;}lastW=w;lastH=h;clamp();};
 const zoom=(factor:number,fit=false)=>{const cx=(viewport.clientWidth/2-x)/scale,cy=(viewport.clientHeight/2-y)/scale;scale=fit?min:Math.max(min,Math.min(min*4,scale*factor));x=viewport.clientWidth/2-cx*scale;y=viewport.clientHeight/2-cy*scale;clamp();};
 new ResizeObserver(resize).observe(viewport);resize();
 document.getElementById('zoom-in')!.addEventListener('click',()=>zoom(1.25));document.getElementById('zoom-out')!.addEventListener('click',()=>zoom(.8));document.getElementById('zoom-fit')!.addEventListener('click',()=>zoom(1,true));
 const fs=document.getElementById('fullscreen') as HTMLButtonElement;if(!document.documentElement.requestFullscreen)fs.hidden=true;else fs.addEventListener('click',async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}catch{ /* viewport already fills browser */ }});
 let drag:{id:number;sx:number;sy:number;x:number;y:number;moved:boolean}|null=null;let suppress=false;
 viewport.addEventListener('pointerdown',e=>{if(e.button!==0||drag)return;suppress=false;drag={id:e.pointerId,sx:e.clientX,sy:e.clientY,x,y,moved:false};});
 viewport.addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;const dx=e.clientX-drag.sx,dy=e.clientY-drag.sy;if(Math.hypot(dx,dy)>7&&!drag.moved){drag.moved=true;viewport.setPointerCapture(e.pointerId);}if(drag.moved){x=drag.x+dx;y=drag.y+dy;clamp();}});
 const stop=(e:PointerEvent)=>{if(drag?.id===e.pointerId){suppress=drag.moved;drag=null;}};viewport.addEventListener('pointerup',stop);viewport.addEventListener('pointercancel',stop);viewport.addEventListener('lostpointercapture',stop);viewport.addEventListener('click',e=>{if(suppress){e.preventDefault();e.stopImmediatePropagation();suppress=false;}},true);
 viewport.addEventListener('wheel',e=>{e.preventDefault();zoom(e.deltaY<0?1.12:.89);},{passive:false});
}
