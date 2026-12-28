# Writes index.html and how.html from the .page.html files: puts the app's own icons and logo into it. Run: python3 build.py
import re, pathlib
here = pathlib.Path(__file__).parent
src = (here / '../app/src/app/icon.ts').read_text()
def icon(name):
    body = re.search(r'\n  %s: \{(.*?)\},?\n' % name, src).group(1)
    p = dict(re.findall(r"(back|pane|fill|line): '([^']*)'", body))
    paths = ''.join(f'<path class="{k}" d="{p[k]}"/>' for k in ('back', 'pane', 'fill', 'line') if k in p)
    return f'<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">{paths}</svg>'
logo = re.search(r"selector: 'app-logo',\s*template: `\s*(<svg.*?</svg>)`", src, re.S).group(1)
for source, page in (('home.page.html', 'index.html'), ('how.page.html', 'how.html')):
    s = (here / source).read_text()
    s = re.sub(r'\{icon:(\w+)\}', lambda m: icon(m.group(1)), s).replace('{logo}', logo)
    (here / page).write_text(s)
(here / 'favicon.svg').write_text(logo.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ').replace(' aria-hidden="true"', ''))
