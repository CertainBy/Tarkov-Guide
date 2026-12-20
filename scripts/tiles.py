import requests,itertools,concurrent.futures,io,pathlib
from PIL import Image
dest=pathlib.Path('web/maps')
def stitch(m,z,n,save):
 def fetch(ij):
  i,j=ij
  f=pathlib.Path('.work/'+save+f'{z}-{i}-{j}.png')
  if not f.exists():
   r=requests.get(f'https://assets.tarkov.dev/maps/{m}/{z}/{i}/{j}.png',timeout=22)
   if not r.ok:return
   f.write_bytes(r.content)
  im=Image.open(f).convert('RGBA')
  return i,j,im
 with concurrent.futures.ThreadPoolExecutor(10) as pool:images=[a for a in pool.map(fetch,itertools.product(range(n),repeat=2)) if a]
 s=images[0][-1].width
 out=Image.new('RGBA',(n*s,n*s))
 for i,j,p in images:out.paste(p,(i*s,j*s))
 print(m,s,len(images),out.getbbox(),flush=True)
 out.save(dest/(save+'.webp'),quality=92)
 out.thumbnail((440,440));out.save('.work/'+save+'.png')
stitch('labs_v4/1st',3,8,'lab')
stitch('labyrinth/main',3,8,'maze')
stitch('icebreaker/07_helipad',2,4,'helipad')
stitch('labs_v4/technical',3,8,'lab-b')
stitch('labs_v4/2nd',3,8,'lab-2')
import json
levels=next(a['maps'][0]['layers'] for a in json.load(open('.work/geo.json',encoding='utf8')) if a['normalizedName']=='icebreaker')
for level in levels:
 p=level['tilePath'].split('maps/')[1].split('/{')[0]
 idx=p.split('/')[1][:2]
 if idx!='07':stitch(p,2,4,'deck'+idx)
