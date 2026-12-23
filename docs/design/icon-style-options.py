g={}; exec(open('gen.py').read().split("A={")[0],g); fonts=g['fonts']
W,K,E,P,BG='#eef6ff','#0b2f3a','#5eead4','#ffab76','#121a29'
def eye(x,y,c,h=7,w=4.6): return f'<rect x="{x-w/2}" y="{y-h/2}" width="{w}" height="{h}" rx="{w/2}" fill="{c}"/>'
def smile(x,y,r,c,w): return f'<path d="M{x-r} {y}q{r} {r*1.2} {2*r} 0" fill="none" stroke="{c}" stroke-width="{w}" stroke-linecap="round"/>'
def rr(x,y,w,h,r,f,ex=''): return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{f}" {ex}/>'
face=lambda c,x=25,y=31:eye(x-6,y,c,8,5)+eye(x+6,y,c,8,5)+smile(x,y+6.5,5,c,3)
T='transform="rotate(-6 26 36)"'; TP='transform="rotate(14 51 18)"'
def chunky(i):
  return f'<g {T}>{rr(5,17,40,30,8,W)}{rr(9.5,21.5,31,21,4.5,K)}{face(E)}{rr(2.5,49,45,7,3.5,W)}</g><path d="M44 36q8-1 8-9" fill="none" stroke="{W}" stroke-width="5.500" stroke-linecap="round"/><g {TP}>{rr(43.500,6,15,23,4.500,P)}{rr(46.800,10,8.400,13,1.800,K)}</g>'
def line(i):
  s='fill="none" stroke-width="3.200" stroke-linecap="round" stroke-linejoin="round"'
  return f'<g {T}><rect x="8" y="19" width="35" height="27" rx="6" {s} stroke="{W}"/>{eye(19.5,30,E,6,3.4)}{eye(31.5,30,E,6,3.4)}{smile(25.5,36,4.5,E,3)}<path d="M5 52.500h41" {s} stroke="{W}"/></g><path d="M43.500 35.500q8 0 7.800-7.500" {s} stroke="{W}"/><g {TP}><rect x="45" y="8" width="12.500" height="19.500" rx="3.500" {s} stroke="{P}"/><path d="M49.800 23.300h3" {s} stroke="{P}" /></g>'
def clay(i):
  return f'''<defs><linearGradient id="{i}w" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fff"/><stop offset="1" stop-color="#b4c6de"/></linearGradient><linearGradient id="{i}p" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#ffcda8"/><stop offset="1" stop-color="#ee7f45"/></linearGradient><linearGradient id="{i}k" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#0a2530"/><stop offset="1" stop-color="#17505c"/></linearGradient><radialGradient id="{i}b" cx=".35" cy=".2" r="1"><stop stop-color="#2c3d62"/><stop offset="1" stop-color="#0c1220"/></radialGradient><filter id="{i}s" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="2.500" stdDeviation="2" flood-color="#000" flood-opacity=".5"/></filter></defs>
{rr(0,0,64,64,0,f"url(#{i}b)")}<g filter="url(#{i}s)"><path d="M43 37q9-1 8.500-10" fill="none" stroke="url(#{i}w)" stroke-width="6" stroke-linecap="round"/><g {T}>{rr(5,17,40,30,8.5,f"url(#{i}w)")}{rr(9.5,21.5,31,21,5,f"url(#{i}k)")}{face(E)}</g></g><g filter="url(#{i}s)"><g {T}>{rr(2.5,48,45,8,4,f"url(#{i}w)")}</g></g><g filter="url(#{i}s)"><g {TP}>{rr(43.5,6,15,23,5,f"url(#{i}p)")}{rr(46.8,10,8.4,13,2,f"url(#{i}k)")}</g></g>'''
def glass(i):
  return f'''<defs><linearGradient id="{i}b" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#1f7f7a"/><stop offset=".5" stop-color="#15233f"/><stop offset="1" stop-color="#3a3f9c"/></linearGradient><linearGradient id="{i}g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff" stop-opacity=".62"/><stop offset="1" stop-color="#fff" stop-opacity=".2"/></linearGradient><linearGradient id="{i}p" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#ffd3b0" stop-opacity=".98"/><stop offset="1" stop-color="#ff8f52" stop-opacity=".8"/></linearGradient></defs>
{rr(0,0,64,64,0,f"url(#{i}b)")}<path d="M44 36q8-1 8-9" fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="5" stroke-linecap="round"/><g {T}>{rr(5,17,40,30,8,f"url(#{i}g)",'stroke="#fff" stroke-opacity=".75" stroke-width="1"')}{face("#fff")}{rr(2.5,49,45,7,3.5,f"url(#{i}g)",'stroke="#fff" stroke-opacity=".75" stroke-width="1"')}</g><g {TP}>{rr(43.5,6,15,23,4.500,f"url(#{i}p)",'stroke="#fff" stroke-opacity=".8" stroke-width="1"')}</g>'''
def sticker(i):
  body=lambda f,s:f'<g {T}>{rr(5,17,40,30,8,f,s)}{rr(2.5,49,45,7,3.5,f,s)}</g><path d="M44 36q8-1 8-9" fill="none" stroke="{f}" stroke-width="{13 if s else 5.5}" stroke-linecap="round"/><g {TP}>{rr(43.5,6,15,23,4.5,f,s)}</g>'
  return f'<g transform="translate(3 2.500) scale(.91)">{body("#fff",chr(115)+"troke=\"#fff\" stroke-width=\"7.500\" stroke-linejoin=\"round\"")}<g {T}>{rr(5,17,40,30,8,E)}{rr(9.5,21.5,31,21,4.5,K)}{face("#fff")}{rr(2.5,49,45,7,3.5,"#2bb5a2")}</g><path d="M44 36q8-1 8-9" fill="none" stroke="#2bb5a2" stroke-width="5.500" stroke-linecap="round"/><g {TP}>{rr(43.5,6,15,23,4.5,"#ff8f52")}{rr(46.8,10,8.4,13,1.8,K)}</g></g>'
def neon(i):
  s='fill="none" stroke-width="2.600" stroke-linecap="round" stroke-linejoin="round"'
  d=f'<g {T}><rect x="8" y="19" width="35" height="27" rx="6" {s} stroke="{E}"/>{eye(19.5,30,"#fff",6,3)}{eye(31.5,30,"#fff",6,3)}{smile(25.5,36,4.5,"#fff",2.6)}<path d="M5 52.500h41" {s} stroke="{E}"/></g><path d="M43.500 35.500q8 0 7.800-7.500" {s} stroke="{E}"/><g {TP}><rect x="45" y="8" width="12.500" height="19.500" rx="3.500" {s} stroke="#ff9a5c"/></g>'
  return f'<defs><filter id="{i}f" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="2.800"/></filter></defs>{rr(0,0,64,64,0,"#090d18")}<g filter="url(#{i}f)" opacity=".95">{d}</g>{d}'
def opened(i): # seen from the front with its keyboard toward us
  keys=''.join(f'<path d="M{13-j*1.7+n*(5.1+j*.55)} {47.2+j*3.3}h{3.3+j*.35}" stroke="#7f93b2" stroke-width="1.900" stroke-linecap="round"/>' for j in range(2) for n in range(6))
  return f'{rr(7,14,37,29,6.500,W)}{rr(11,18,29,21,3.500,K)}{face(E,25.5,27)}<path d="M9.500 44h32a3 3 0 0 1 2.800 1.900l3 7.600a2.600 2.600 0 0 1-2.400 3.500H6a2.600 2.600 0 0 1-2.400-3.500l3-7.600A3 3 0 0 1 9.500 44z" fill="{W}"/>{keys}<path d="M43.500 33q8.500-.5 8.500-7" fill="none" stroke="{W}" stroke-width="5" stroke-linecap="round"/><g {TP}>{rr(44,5,14.5,22.5,4.200,P)}{rr(47,9,8.5,12.500,1.700,K)}</g>'
def cut(i): # one colour, everything else cut out
  return f'{rr(0,0,64,64,0,E)}<g {T}>{rr(5,17,40,30,8,BG)}{eye(19,29.5,E,9,5.6)}{eye(31,29.5,E,9,5.6)}{smile(25,36.8,5.5,E,3.500)}{rr(2.5,49.500,45,7,3.5,BG)}</g><path d="M44 36q8-1 8-9" fill="none" stroke="{BG}" stroke-width="5.500" stroke-linecap="round"/><g {TP}>{rr(43.5,6,15,23,4.5,BG)}{rr(47,10,8,12.500,1.600,E)}</g>'
V=[('Bold','Same drawing, bigger and thicker.',chunky),('Line','Only outlines. Light and clean.',line),('Soft 3D','Rounded and lit, like a small toy.',clay),('Glass','See-through layers, like the app itself.',glass),('Sticker','Bright colours with a white edge.',sticker),('Neon','Glowing lines in the dark.',neon),('Open laptop','You can see the keyboard.',opened),('Two colours','One dark shape on mint.',cut)]
n=[0]
def ic(f,s='tile'):
  n[0]+=1;i=f'q{n[0]}'
  m='<circle cx="32" cy="32" r="32"/>' if s=='circle' else f'<rect width="64" height="64" rx="{15 if s=="tile" else 11}"/>'
  d=f(i); bg=''
  if s=='circle': # background to the edge, drawing smaller
    import re
    bgm=re.search(r'<rect x="0" y="0" width="64" height="64" rx="0" fill="[^"]+" />',d) or re.search(r'<rect x="0" y="0" width="64" height="64"[^>]*>',d)
    if bgm: bg=bgm.group(0); d=d.replace(bg,'')
    defs=re.search(r'<defs>.*?</defs>',d,re.S)
    if defs: bg=defs.group(0)+bg; d=d.replace(defs.group(0),'')
    d=f'<g transform="translate(32 33) scale(.78) translate(-31 -32)">{d}</g>'
  return f'<svg viewBox="0 0 64 64"><clipPath id="{i}c">{m}</clipPath><g clip-path="url(#{i}c)"><rect width="64" height="64" fill="{BG}"/>{bg}{d}</g></svg>'
bar=lambda f,c:f'<div class="bar {c}"><i class=t32>{ic(f,"s")}</i><span></span><i class=t16>{ic(f,"s")}</i><b>18:42</b></div>'
cards=''.join(f'<section><i class=hero>{ic(f)}</i><div class=r><h2>{k}. {t}</h2><p>{d}</p><div class=u><i class=big>{ic(f,"circle")}</i><div>{bar(f,"dk")}{bar(f,"lt")}</div></div></div></section>' for k,(t,d,f) in enumerate(V,1))
open('styles.html','w').write(f"""<meta charset=utf8><style>{fonts}*{{box-sizing:border-box}}body{{margin:0;font:400 18px/1.4 B;color:#16211f;background:#e9eeed;width:1240px;padding:40px}}svg{{display:block;width:100%;height:100%}}h1{{font:600 34px/1.15 B;margin:0 0 6px}}h2{{font:600 23px B;margin:0}}p{{margin:0;color:#46534f}}
main{{display:grid;grid-template-columns:1fr 1fr;column-gap:44px;margin-top:20px}}section{{display:grid;grid-template-columns:190px 1fr;gap:24px;align-items:center;padding:22px 0;border-top:1px solid #c5cfcc}}.hero{{width:190px;height:190px}}
.u{{display:grid;grid-template-columns:72px 1fr;gap:18px;align-items:center;margin-top:10px}}.big{{width:72px;height:72px}}.bar{{display:flex;align-items:center;gap:10px;height:44px;padding:0 12px;border-radius:8px;margin:6px 0;font-size:14px}}.bar span{{flex:1}}.bar b{{font-weight:400}}.dk{{background:#1f2227;color:#fff}}.lt{{background:#f6f8fa;color:#222}}.t32{{width:32px;height:32px}}.t16{{width:16px;height:16px}}</style><h1>Laptop waving your phone, in 8 styles</h1><p>Each one large, then as a round phone icon, on the taskbar, and small beside the clock.</p><main>{cards}</main>""")
