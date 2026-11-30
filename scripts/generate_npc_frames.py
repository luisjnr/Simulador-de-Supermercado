"""Gera ciclos de caminhada a partir dos desenhos originais (requer Pillow)."""
from PIL import Image
from pathlib import Path
import math
ROOT=Path(__file__).resolve().parents[1]/'public/assets/npcs'
for path in sorted(ROOT.glob('*.png')):
    if path.stem.endswith('_walk'): continue
    original=Image.open(path).convert('RGBA')
    original.thumbnail((48,56),Image.Resampling.NEAREST)
    w,h=original.size
    # Segmentos inferiores alternam extensão, enquanto o tronco acompanha o passo.
    hip=round(h*.77); split=w//2
    sheet=Image.new('RGBA',(64*8,64))
    for frame in range(8):
        phase=2*math.pi*frame/8; stride=math.sin(phase); bob=round(abs(stride)*2)
        base=Image.new('RGBA',(64,64)); x=(64-w)//2; y=62-h-bob
        base.alpha_composite(original.crop((0,0,w,hip)),(x+round(math.cos(phase)),y))
        for left,right,sign in [(0,split,1),(split,w,-1)]:
            leg=original.crop((left,hip,right,h))
            height=max(1,leg.height+round(sign*stride*3))
            leg=leg.resize((leg.width,height),Image.Resampling.NEAREST)
            base.alpha_composite(leg,(x+left,y+hip))
        sheet.alpha_composite(base,(64*frame,0))
    sheet.save(ROOT/f'{path.stem}_walk.png')
