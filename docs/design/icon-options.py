import base64
R='/home/user/dashy/'
b=lambda p:base64.b64encode(open(p,'rb').read()).decode()
import glob
F=R+'agent/src/ui/page/fonts/'
fonts=''.join(f"@font-face{{font-family:B;font-weight:{w};src:url(data:font/woff2;base64,{b(glob.glob(F+g)[0])})}}" for w,g in((400,'barlow-latin-400*'),(600,'barlow-latin-600*'))) if glob.glob(F+'barlow-latin-400*') else ''
if not fonts:
  fonts=''.join(f"@font-face{{font-family:B;font-weight:{w};src:url(data:font/woff2;base64,{b(F+g)})}}" for w,g in((400,'barlow-400.woff2'),(600,'barlow-600.woff2')))
def cells(rows,col,ox=0,oy=0):
  out=''
  for y,r in enumerate(rows):
    x=0
    while x<len(r):
      c=r[x]; n=x
      while n<len(r) and r[n]==c:n+=1
      if c in col: out+=f'<rect x="{x+ox}" y="{y+oy}" width="{n-x}" height="1" fill="{col[c]}"/>'
      x=n
  return out
A={
1:('Two devices','#0b5d55',{'L':'#f3fbf9','s':'#0e8076','P':'#ffab76','p':'#7c3413'},"""LLLLLLLLL...
LsssssssL...
LsssssssL...
Lssssss.....
Lssssss.PPPP
Lssssss.PppP
LLLLLLL.PppP
........PppP
LLLLLLL.PppP
........PPPP"""),
2:('Crossing','#5eead4',{'L':'#06302c','P':'#06302c','o':'#e4572e'},"""LLLLLL......
LLLLLL......
LLLLLL.o.PPP
LLLLLLo..PPP
LLLLLL.o.PPP
LLLLLLo..PPP
.........PPP
LLLLLLL..PPP"""),
3:('Home','#ffab76',{'L':'#3a1a0a','o':'#fff4e8'},""".....LL.....
....LLLL....
...LLLLLL...
..LLLLLLLL..
.LLLLLLLLLL.
LLLLLLLLLLLL
.LLooooooLL.
.LLooooooLL.
.LLooooooLL.
.LLLLLLLLLL.
.LooooooooL."""),
4:('Hello','#3f5fe0',{'L':'#f4f7ff','s':'#141c4a','o':'#5eead4'},""".LLLLLLLLLL.
.LssssssssL.
.LssossossL.
.LssossossL.
.LssssssssL.
.LsossssosL.
.LssoooossL.
.LssssssssL.
.LLLLLLLLLL.
LLLLLLLLLLLL""")}
def app(n,shape='tile'):
  _,bg,col,art=A[n]; rows=art.split('\n'); assert all(len(r)==12 for r in rows),(n,[len(r) for r in rows])
  oy=(16-len(rows))//2
  if shape=='circle': return f'<svg viewBox="-3 -3 22 22"><circle cx="8" cy="8" r="11" fill="{bg}"/><g shape-rendering="crispEdges">{cells(rows,col,2,oy)}</g></svg>'
  return f'<svg viewBox="0 0 16 16"><rect width="16" height="16" rx="{3 if shape=="tile" else 2}" fill="{bg}"/><g shape-rendering="crispEdges">{cells(rows,col,2,oy)}</g></svg>'
now=f'<img src="data:image/png;base64,{b(R+"docs/icon.png")}">'
css=fonts+"""*{box-sizing:border-box}body{margin:0;font:400 19px/1.4 B;color:#16211f;background:#e9eeed}
svg,img{display:block;width:100%;height:100%}h1{font:600 34px/1.15 B;margin:0}h2{font:600 24px B;margin:0}p{margin:0;color:#46534f}"""
def row(n):
  nm={0:'Now'}.get(n) or f'{n}. {A[n][0]}'
  t={0:'A lightning bolt. It looks like a charging app.',1:'Your laptop with your phone beside it, like the new window.',2:'Pixels jumping from the laptop to the phone.',3:'The pixel house from the app, with your laptop inside.',4:'A friendly laptop that says hello.'}[n]
  g=(lambda s='tile':now) if n==0 else (lambda s='tile':app(n,s))
  phone=f'<div class="ph"><div class="ap"><i class="big rd">{g("circle") if n else now}</i>Dashy</div><div class="ap"><i class="big g"></i>&nbsp;</div></div>'
  bar=lambda c:f'<div class="bar {c}"><i class="d"></i><i class="d"></i><i class="t32">{g("small")}</i><span></span><i class="t16">{g("small")}</i><b>18:42</b></div>'
  return f'<section><i class="hero">{g()}</i><div class="tx"><h2>{nm}</h2><p>{t}</p></div>{phone}<div>{bar("dk")}{bar("lt")}</div></section>'
open('app.html','w').write(f"""<meta charset=utf8><style>{css}
body{{width:1180px;padding:40px}}header{{display:grid;grid-template-columns:1fr 210px 340px;gap:28px;align-items:end;margin-bottom:14px;font-size:16px;color:#46534f}}
section{{display:grid;grid-template-columns:150px 1fr 210px 340px;gap:28px;align-items:center;padding:20px 0;border-top:1px solid #c5cfcc}}
.hero{{width:150px;height:150px}}.tx{{display:grid;gap:6px}}
.ph{{height:140px;border-radius:18px;background:linear-gradient(150deg,#34506b,#7d6a86);display:flex;gap:18px;justify-content:center;align-items:center;color:#fff;font-size:14px;text-align:center}}
.big{{display:block;width:64px;height:64px;margin-bottom:6px}}.rd img{{border-radius:50%}}.g{{border-radius:50%;background:#ffffff40}}
.bar{{display:flex;align-items:center;gap:12px;height:52px;padding:0 14px;border-radius:8px;margin:8px 0;font-size:14px}}.bar span{{flex:1}}.bar b{{font-weight:400}}
.dk{{background:#1f2227;color:#fff}}.lt{{background:#f6f8fa;color:#222}}.d{{width:28px;height:28px;border-radius:6px;background:#8887}}.t32{{width:32px;height:32px}}.t16{{width:16px;height:16px}}</style>
<header><h1>App icon</h1><span>On your phone</span><span>On your taskbar, and small beside the clock</span></header>{''.join(row(n) for n in range(5))}""")
P={
'Stats':""".........aa.
.........aa.
.........aa.
.....aa..aa.
.....aa..aa.
.....aa..aa.
.aa..aa..aa.
.aa..aa..aa.
.aa..aa..aa.
.aa..aa..aa.
............
bbbbbbbbbbbb""",
'Media':"""...aaaaaaaa.
...aaaaaaaa.
...a......a.
...a......a.
...a......a.
...a......a.
...a......a.
.bba....bba.
bbbb...bbbb.
bbbb...bbbb.
.bb.....bb..""",
'YouTube':""".aaaaaaaaaa.
aaaa.aaaaaaa
aaaa..aaaaaa
aaaa...aaaaa
aaaa....aaaa
aaaa...aaaaa
aaaa..aaaaaa
aaaa.aaaaaaa
.aaaaaaaaaa.
............
bbbbbaaaaaaa""",
'Clipboard':"""...bbbbbb...
.aabbbbbbaa.
.a........a.
.a.aaaaaa.a.
.a........a.
.a.aaaaaa.a.
.a........a.
.a.aaaa...a.
.a........a.
.a........a.
.aaaaaaaaaa.""",
'Files':""".aaaaaaa....
.a.....aa...
.a.....aaa..
.a........a.
.a...bb...a.
.a..bbbb..a.
.a.bbbbbb.a.
.a...bb...a.
.a...bb...a.
.a...bb...a.
.a........a.
.aaaaaaaaaa.""",
'Screen':""".aaaaaaaaaa.
.a........a.
.a..bbbb..a.
.a.bb..bb.a.
.a.bb..bb.a.
.a..bbbb..a.
.a........a.
.aaaaaaaaaa.
............
aaaaaaaaaaaa""",
'Tasks':"""bb.aaaaaaaaa
bb.aaaaaaaaa
............
bb.aaaaaa...
bb.aaaaaa...
............
bb.aaaaaaaa.
bb.aaaaaaaa.
............
bb.aaaa.....
bb.aaaa.....""",
'Apps':"""aaaaa..aaaaa
aaaaa..aaaaa
aaaaa..aaaaa
aaaaa..aaaaa
aaaaa..aaaaa
............
............
aaaaa....bb.
aaaaa....bb.
aaaaa..bbbbb
aaaaa..bbbbb
aaaaa....bb.""",
'Slides':"""aaaaaaaaaaaa
.a..b.....a.
.a..bb....a.
.a..bbb...a.
.a..bbbb..a.
.a..bbb...a.
.a..bb....a.
.a..b.....a.
.aaaaaaaaaa.
.....aa.....
...aa..aa...""",
'Touchpad':"""aaaaaaaaaaaa
a..........a
a...b......a
a...bb.....a
a...bbb....a
a...bbbb...a
a...bbbbb..a
a...bb.b...a
aaaaaaaaaaaa
a....aa....a
aaaaaaaaaaaa""",
'Controls':"""..bbb.......
aabbbaaaaaaa
..bbb.......
............
.......bbb..
aaaaaaabbbaa
.......bbb..
............
...bbb......
aaabbbaaaaaa
...bbb......""",
'Settings':""".....aa.....
.aa.aaaa.aa.
.aaaaaaaaaa.
..aaaaaaaa..
.aaabbbbaaa.
aaaabbbbaaaa
aaaabbbbaaaa
.aaabbbbaaa.
..aaaaaaaa..
.aaaaaaaaaa.
.aa.aaaa.aa.
.....aa....."""}
D={
'Stats':'<rect class=a x=3 y=12 width=4.5 height=9 rx=1.5 /><rect class=a x=9.75 y=7.5 width=4.5 height=13.5 rx=1.5 /><rect class=b x=16.5 y=3 width=4.5 height=18 rx=1.5 />',
'Media':'<path class=a d="M8 5.2 20 3v3.8L10.4 8.6V18H8z"/><path class=a d="M17.6 5H20v11h-2.4z"/><circle class=b cx=6.8 cy=18 r=3.6 /><circle class=b cx=16.4 cy=16 r=3.6 />',
'YouTube':'<rect class=a x=2 y=4 width=20 height=13 rx=3 /><path class=k d="M10 7.5v6l5-3z"/><rect class=a x=2 y=19.4 width=20 height=2 rx=1 /><circle class=b cx=8 cy=20.4 r=2.2 />',
'Clipboard':'<rect class=a x=4 y=4 width=16 height=18 rx=3 /><rect class=b x=8 y=2 width=8 height=5 rx=1.6 /><path class=k d="M8 11h8v1.8H8zM8 15h5.5v1.8H8z"/>',
'Files':'<path class=a d="M7 2h7l6 6v11a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3z"/><path class=b d="M14 2l6 6h-4.5A1.5 1.5 0 0 1 14 6.500z"/><path class=k d="M12 10.500l4 4.300h-2.900V19h-2.200v-4.200H8z"/>',
'Screen':'<rect class=a x=3 y=4 width=18 height=12.500 rx=2.500 /><rect class=b x=1 y=18 width=22 height=2.500 rx=1.250 /><path class=k d="M12 7.200c2.600 0 4.600 1.300 5.600 3-1 1.700-3 3-5.600 3s-4.600-1.300-5.600-3c1-1.700 3-3 5.600-3z"/><circle class=a cx=12 cy=10.200 r=1.600 />',
'Tasks':'<circle class=b cx=4.500 cy=5.500 r=2 /><circle class=b cx=4.500 cy=12 r=2 /><circle class=b cx=4.500 cy=18.500 r=2 /><rect class=a x=9 y=3.800 width=13 height=3.400 rx=1.700 /><rect class=a x=9 y=10.300 width=8 height=3.400 rx=1.700 /><rect class=a x=9 y=16.800 width=10.500 height=3.400 rx=1.700 />',
'Apps':'<rect class=a x=3 y=3 width=8 height=8 rx=2.400 /><rect class=a x=13 y=3 width=8 height=8 rx=2.400 /><rect class=a x=3 y=13 width=8 height=8 rx=2.400 /><circle class=b cx=17 cy=17 r=4 />',
'Slides':'<rect class=a x=2 y=3 width=20 height=13 rx=2.500 /><path class=k d="M10 6.500v6l5-3z"/><path class=b d="M11 16h2v2.300l3.600 2.200-1 1.700L12 20l-3.600 2.200-1-1.700 3.600-2.200z"/>',
'Touchpad':'<rect class=a x=2 y=4 width=20 height=16 rx=3 /><path class=k d="M2 14.700h20v1.300H2zM11.400 15.300h1.200V20h-1.200z"/><path class=b stroke="#121a29" stroke-width=1 d="M9.500 5.500l7.500 3.700-3.200 1.200-1.200 3.200z"/>',
'Controls':'<rect class=a x=2 y=5 width=20 height=2.400 rx=1.200 /><rect class=a x=2 y=10.800 width=20 height=2.400 rx=1.200 /><rect class=a x=2 y=16.600 width=20 height=2.400 rx=1.200 /><circle class=b cx=7 cy=6.200 r=3 /><circle class=b cx=16 cy=12 r=3 /><circle class=b cx=9.500 cy=17.800 r=3 />',
'Settings':'<g class=a>'+''.join(f'<rect x=10 y=1.500 width=4 height=21 rx=1.500 transform="rotate({k} 12 12)"/>' for k in(0,45,90,135))+'<circle cx=12 cy=12 r=7.600 /></g><circle class=b cx=12 cy=12 r=3.600 />'}
import re
src=open(R+'app/src/app/sections.ts').read()
cur={m[0]:m[1] for m in re.findall(r"label: '(\w+)', icon: '([^']+)'",src)}
names=list(P)
def px(n):
  r=P[n].split('\n'); assert all(len(x)==12 for x in r),(n,[len(x) for x in r])
  return f'<svg viewBox="0 0 12 12" shape-rendering="crispEdges">{cells(r,{"a":"#5eead4","b":"#ffab76"},0,(12-len(r))//2)}</svg>'
sets=[('Now','One colour, common shapes. Stats and Apps look almost the same.',lambda n:f'<svg viewBox="0 0 24 24"><path fill="#5eead4" d="{cur[n]}"/></svg>'),
('A. Pixel','Built from squares, like the pixel house and the file pixels.',px),
('B. Soft two-colour','Smooth and rounded, with a second colour on the part that matters.',lambda n:f'<svg viewBox="0 0 24 24">{D[n]}</svg>')]
open('in.html','w').write(f"""<meta charset=utf8><style>{css}
body{{width:1380px;padding:40px}}h1{{margin-bottom:22px}}.c{{display:grid;grid-template-columns:repeat(3,1fr);gap:26px}}.c>div>p{{min-height:56px;margin:4px 0 12px}}
.s{{background:radial-gradient(120% 70% at 10% 0,#17403f,transparent),radial-gradient(100% 60% at 100% 100%,#1c2b57,transparent),#060b14;border-radius:26px;padding:18px;display:grid;grid-template-columns:1fr 1fr;gap:10px;color:#eef6ff}}
.t{{display:flex;align-items:center;gap:13px;height:66px;padding:0 15px;border-radius:16px;background:#ffffff12;border:1px solid #ffffff1a;font-weight:600;font-size:18px}}.t i{{width:30px;height:30px;flex:none}}.p0 .t i{{width:36px;height:36px}}
.a{{fill:#5eead4}}.b{{fill:#ffab76}}.k{{fill:#121a29}}</style><h1>Icons inside the app</h1><div class=c>{''.join(f'<div><h2>{t}</h2><p>{d}</p><div class="s {"p0" if t[0]=="A" else ""}">'+''.join(f'<div class=t><i>{f(n)}</i>{n}</div>' for n in names)+'</div></div>' for t,d,f in sets)}</div>""")
