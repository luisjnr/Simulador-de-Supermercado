from PIL import Image, ImageDraw
from pathlib import Path
root=Path(__file__).resolve().parents[1]/'public/assets'
(root/'props').mkdir(exist_ok=True)
# Pixel art basket, transparent, four load levels plus empty. Handle is anchored at top center.
for level in range(5):
 im=Image.new('RGBA',(28,24));d=ImageDraw.Draw(im)
 d.polygon([(3,10),(25,10),(22,22),(6,22)],fill='#173b44',outline='#10262f')
 d.polygon([(5,12),(23,12),(20,20),(8,20)],fill='#289aa0')
 for i in [9,14,19]:d.line((i,14,i,19),fill='#144f59',width=2)
 d.line((5,13,23,13),fill='#52c8c3',width=1)
 for i,(x,y,c) in enumerate([(6,9,'#edb94d'),(12,5,'#d36955'),(18,8,'#90bd68'),(9,3,'#f3e8c9')][:level]):
  d.rectangle((x,y,x+5,13),fill=c,outline='#574b3a');d.line((x+1,y+1,x+4,y+1),fill='#fff1cb')
 d.line([(4,11),(4,6),(8,2),(20,2),(24,6),(24,11)],fill='#173b44',width=2)
 d.line((9,2,19,2),fill='#83d5d2');d.rectangle((3,11,25,12),fill='#1b6570')
 im.save(root/'props'/f'basket_{level}.png')
# Counter terminal and a single grocery parcel, matching the original pixel sprites.
im=Image.new('RGBA',(32,30));d=ImageDraw.Draw(im)
d.rectangle((4,21,28,27),fill='#314650',outline='#13282e');d.rectangle((13,15,18,22),fill='#435969')
d.rounded_rectangle((4,2,27,17),radius=2,fill='#263945',outline='#13282e',width=2);d.rectangle((7,5,24,13),fill='#85c8bb');d.rectangle((9,7,18,9),fill='#29695e');d.rectangle((20,10,23,12),fill='#eff6be');im.save(root/'props'/'terminal.png')
im=Image.new('RGBA',(20,18));d=ImageDraw.Draw(im);d.polygon([(1,5),(10,1),(19,5),(19,15),(10,17),(1,13)],fill='#a76b37',outline='#593c29');d.polygon([(1,5),(10,1),(19,5),(10,9)],fill='#edb779',outline='#704f32');d.line((10,9,10,16),fill='#704f32');d.line((6,3,15,7),fill='#f5dfab',width=2);im.save(root/'props'/'parcel.png')
# Employee artwork based on the existing woman and delivery employee.
for key,source in [('cashier','cliente_avental'),('stocker','entregador')]:
 original=Image.open(root/'npcs'/f'{source}.png').convert('RGBA'); original.thumbnail((48,56),Image.Resampling.NEAREST)
 if key=='stocker':
  px=original.load()
  for y in range(original.height):
   for x in range(original.width):
    r,g,b,a=px[x,y]
    if a and b>r*1.25 and b>g*1.08: px[x,y]=(max(18,int(g*.65)),min(255,int(b*.84)),max(35,int(g*.75)),a)
 base=Image.new('RGBA',(64,64));base.alpha_composite(original,((64-original.width)//2,62-original.height));base.save(root/'props'/f'{key}.png')
 if key=='cashier':
  sheet=Image.new('RGBA',(64*4,64));
  for i in range(4):
   fr=Image.new('RGBA',(64,64)); fr.alpha_composite(base,(0,-(i%2)))
   sheet.alpha_composite(fr,(i*64,0))
  sheet.save(root/'props'/'cashier_scan.png')
 else:
  walk=Image.open(root/'npcs'/f'{source}_walk.png').convert('RGBA');px=walk.load()
  for y in range(walk.height):
   for x in range(walk.width):
    r,g,b,a=px[x,y]
    if a and b>r*1.25 and b>g*1.08: px[x,y]=(max(18,int(g*.65)),min(255,int(b*.84)),max(35,int(g*.75)),a)
  walk.save(root/'props'/'stocker_walk.png')
