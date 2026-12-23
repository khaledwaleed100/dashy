import re
g={}; src=open('gen.py').read().split("A={")[0]; exec(src,g)
css=g['css'] if 'css' in g else None
fonts=g['fonts']
# w: body, k: screen, e: face, p: second colour, bg
C=dict(bg='#0b5d55',w='#f3fbf9',k='#06302c',e='#5eead4',p='#ffab76')
def smile(x,y,r,c,w): return f'<path d="M{x-r} {y}q{r} {r*1.15} {2*r} 0" fill="none" stroke="{c}" stroke-width="{w}" stroke-linecap="round"/>'
def eye(x,y,c,h=7,w=4.6): return f'<rect x="{x-w/2}" y="{y-h/2}" width="{w}" height="{h}" rx="{w/2}" fill="{c}"/>'
def one(c): # base is the smile
  return f'<rect x="13" y="12" width="38" height="27" rx="7" fill="{c["w"]}"/>{eye(25,25.5,c["k"],10,6)}{eye(39,25.5,c["k"],10,6)}<path d="M10 44q22 15 44 0" fill="none" stroke="{c["p"]}" stroke-width="6.5" stroke-linecap="round"/>'
def two(c): # waves the phone
  return f'''<g transform="rotate(-6 26 38)"><rect x="8" y="20" width="35" height="26" rx="5.5" fill="{c["w"]}"/><rect x="11.500" y="23.500" width="28" height="19" rx="3" fill="{c["k"]}"/>{eye(20.5,30.5,c["e"],6.5,4.2)}{eye(30.5,30.5,c["e"],6.5,4.2)}{smile(25.5,35.8,4.2,c["e"],2.6)}<rect x="4" y="47.500" width="43" height="5.500" rx="2.750" fill="{c["w"]}"/></g>
<path d="M43 36q8 0 8-10" fill="none" stroke="{c["w"]}" stroke-width="4" stroke-linecap="round"/><g transform="rotate(14 51 19)"><rect x="45" y="9" width="12" height="19" rx="3" fill="{c["p"]}"/><rect x="47.300" y="12" width="7.400" height="11" rx="1.200" fill="{c["k"]}"/></g>'''
def three(c): # the screen is a speech bubble
  return f'<path d="M17 10h30a8 8 0 0 1 8 8v14a8 8 0 0 1-8 8H29l-8.500 7.200c-1 .8-2.500.1-2.500-1.200v-6h-1a8 8 0 0 1-8-8V18a8 8 0 0 1 8-8z" fill="{c["w"]}"/>{eye(25,22,c["k"],8,5)}{eye(39,22,c["k"],8,5)}{smile(32,29,5.5,c["k"],3.2)}<rect x="8" y="49.500" width="48" height="6" rx="3" fill="{c["p"]}"/>'
def four(c): # laptop and phone, friends
  return f'''<rect x="7" y="15" width="38" height="28" rx="6" fill="{c["w"]}"/><rect x="10.500" y="18.500" width="31" height="21" rx="3.200" fill="{c["k"]}"/>{eye(18.5,26,c["e"],7,4.4)}{eye(29.5,26,c["e"],7,4.4)}{smile(24,31.8,4.4,c["e"],2.700)}<rect x="4" y="45" width="40" height="6" rx="3" fill="{c["w"]}"/>
<rect x="37.500" y="24.500" width="23" height="31" rx="7" fill="{c["bg"]}"/><rect x="40" y="27" width="18" height="26" rx="5" fill="{c["p"]}"/>{eye(45.6,37,c["k"],5.6,3.6)}{eye(52.4,37,c["k"],5.6,3.6)}{smile(49,42.500,3.2,c["k"],2.300)}'''
def five(c): # peeks up from the bottom, one hand up
  return f'''<rect x="8" y="24" width="40" height="50" rx="9" fill="{c["w"]}"/><rect x="12.500" y="28.500" width="31" height="50" rx="5" fill="{c["k"]}"/>{eye(21.5,40,c["e"],10,6)}{eye(34.5,40,c["e"],10,6)}{smile(28,49.5,6,c["e"],3.6)}
<g transform="rotate(16 54 30)" fill="{c["p"]}"><rect x="46" y="22" width="14" height="15" rx="6"/><rect x="46" y="12" width="4" height="16" rx="2"/><rect x="51" y="10" width="4" height="16" rx="2"/><rect x="56" y="12" width="4" height="16" rx="2"/><rect x="41" y="23" width="10" height="4" rx="2" transform="rotate(28 46 25)"/><rect x="49" y="32" width="8" height="40" rx="4"/></g>'''
V=[('Smile','The keyboard is the smile. The simplest one.',one),('Waving your phone','The laptop holds up your phone to say hello.',two),('Speaking','The screen is a speech bubble, sitting on the keyboard.',three),('Friends','Laptop and phone, both smiling.',four)]
def ic(f,c=C,s='tile'):
  import random
  i='m'+str(random.random())[2:]
  m='<circle cx="32" cy="32" r="32"/>' if s=='circle' else f'<rect width="64" height="64" rx="{15 if s=="tile" else 11}"/>'
  k=' transform="translate(32 32) scale(.8) translate(-32 -32)"' if s=='circle' and f is not five else ''
  return f'<svg viewBox="0 0 64 64"><clipPath id="{i}">{m}</clipPath><g clip-path="url(#{i})"><rect width="64" height="64" fill="{c["bg"]}"/><g{k}>{f(c)}</g></g></svg>'
def bar(f,c): return f'<div class="bar {c}"><i class=d></i><i class=t32>{ic(f,s="s")}</i><span></span><i class=t16>{ic(f,s="s")}</i><b>18:42</b></div>'
rows=''.join(f'<section><i class=hero>{ic(f)}</i><div class=tx><h2>{n}. {t}</h2><p>{d}</p></div><div class=ph><div><i class=big>{ic(f,s="circle")}</i>Dashy</div></div><div>{bar(f,"dk")}{bar(f,"lt")}</div></section>' for n,(t,d,f) in enumerate(V,1))
W=[('Teal',C),('Mint',dict(bg='#5eead4',w='#ffffff',k='#06302c',e='#5eead4',p='#e4572e')),('Night',dict(bg='#121a29',w='#eef6ff',k='#0b2f3a',e='#5eead4',p='#ffab76')),('Blue',dict(bg='#3f5fe0',w='#f4f7ff',k='#141c4a',e='#8be9fd',p='#ffc46b')),('Sand',dict(bg='#ffc79c',w='#fffaf4',k='#3a1a0a',e='#ffab76',p='#c2410c'))]
cols=''.join(f'<div class=w><h3>{n}</h3>'+''.join(f'<i>{ic(f,c)}</i>' for _,_,f in V)+'</div>' for n,c in W)
open('hello.html','w').write(f"""<meta charset=utf8><style>{fonts}*{{box-sizing:border-box}}body{{margin:0;font:400 19px/1.4 B;color:#16211f;background:#e9eeed;width:1180px;padding:40px}}svg{{display:block;width:100%;height:100%}}h1{{font:600 34px/1.15 B;margin:0 0 18px}}h2{{font:600 24px B;margin:0}}p{{margin:0;color:#46534f}}
section{{display:grid;grid-template-columns:150px 1fr 130px 330px;gap:28px;align-items:center;padding:18px 0;border-top:1px solid #c5cfcc}}.hero{{width:150px;height:150px}}.tx{{display:grid;gap:6px}}
.ph{{height:130px;border-radius:18px;background:linear-gradient(150deg,#34506b,#7d6a86);display:grid;place-items:center;color:#fff;font-size:14px;text-align:center}}.big{{display:block;width:64px;height:64px;margin-bottom:6px}}
.bar{{display:flex;align-items:center;gap:12px;height:52px;padding:0 14px;border-radius:8px;margin:8px 0;font-size:14px}}.bar span{{flex:1}}.bar b{{font-weight:400}}.dk{{background:#1f2227;color:#fff}}.lt{{background:#f6f8fa;color:#222}}.d{{width:28px;height:28px;border-radius:6px;background:#8887}}.t32{{width:32px;height:32px}}.t16{{width:16px;height:16px}}
.w{{display:grid;grid-template-columns:120px repeat(4,96px);gap:26px;align-items:center;margin-top:16px}}.w i{{width:96px;height:96px}}h3{{font:600 20px B;margin:0}}</style><h1>The laptop saying hello</h1>{rows}<h1 style="margin-top:34px;border-top:1px solid #c5cfcc;padding-top:28px">Any of them in other colours</h1>{cols}""")
