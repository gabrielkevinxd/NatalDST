# Extrai o logótipo dstelecom embebido no index.html e gera a versão clara com fundo transparente
# (mesma conversão que o jogo faz em prepLogo) em tools/logo-claro.png
import re, base64, io, sys
from PIL import Image
raiz = sys.argv[1]
s = open(raiz + '/index.html', encoding='utf-8').read()
m = re.search(r"const LOGO_DATA = 'data:image/png;base64,([A-Za-z0-9+/=]+)'", s)
im = Image.open(io.BytesIO(base64.b64decode(m.group(1)))).convert('RGBA')
bg = Image.new('RGBA', im.size, (255, 255, 255, 255)); bg.alpha_composite(im)
g = bg.convert('L')
ink = g.point(lambda v: 255 - v)
out = Image.new('RGBA', im.size, (248, 248, 248, 0)); out.putalpha(ink)
bb = ink.point(lambda v: 255 if v > 70 else 0).getbbox()
out = out.crop(bb)
out.save(raiz + '/tools/logo-claro.png')
print(out.size)
