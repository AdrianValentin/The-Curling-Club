"""National teams for The Curling Club from official World Curling results summaries (curlit.com):
  men   - World Men's Curling Championship 2026 (Ogden), round robin
  women - World Women's Curling Championship 2026 (Calgary), round robin
  DEN men did not play WMCC 2026 -> European Championships 2025 A (Lohja), calibrated onto the WMCC scale
          through the 8 nations that played both events (shot % offset, DSC ratio).
Ratings (game scale 1-10, club teams sit at 2-9):
  hit   = shot % at the player's position, as a z-score against all 27 teams at that position
  draw  = 0.7 * that z + 0.3 * the team's Draw Shot Challenge z (lower cm is better, within event)
  tac   = 0.5 * force-efficiency z + 0.5 * final-placing z (within event)
  sweep = not measured anywhere public -> the team's average draw/hit (neutral)
  style = def if the team draws relatively better than it hits, off if the reverse, else bal
Names are made up per nationality; none is a surname on that country's 2026 national team.
usage: python3 tools/natteams.py out.js  -> paste the entries into TEAMS in public/index.html"""
import json, statistics as st, sys
# lead, second, third, fourth, team %, DSC cm, force eff %, final place, field size
M = {'SCO':(91.3,86.1,88.9,89.4,89.0,23.959,74,3),'SWE':(95.5,85.9,86.9,86.9,88.7,14.445,64,1),'CAN':(92.6,85.4,88.5,87.5,88.6,30.777,58,2),
 'SUI':(94.2,86.4,87.2,85.5,88.3,29.673,63,5),'ITA':(90.6,83.9,89.8,82.1,86.6,19.673,59,5),'USA':(91.9,81.1,86.7,81.8,85.8,29.355,61,4),
 'JPN':(91.2,77.8,83.9,86.9,85.6,30.482,50,8),'CHN':(81.4,83.1,79.1,81.5,82.7,20.545,40,7),'KOR':(86.8,77.3,76.7,82.0,80.7,31.909,37,10),
 'GER':(83.6,82.5,80.3,76.6,80.6,22.109,32,9),'CZE':(87.3,77.6,81.2,76.1,80.4,37.614,60,11),'NOR':(89.3,78.9,79.3,78.1,80.3,25.355,32,13),
 'POL':(89.3,76.3,71.6,72.6,77.1,56.782,36,12)}
# KOR fourth is missing in the report: solved from the team average (80.7*4 - other three)
W = {'SUI':(91.9,89.1,88.9,85.2,88.8,25.214,66,1),'CAN':(93.6,89.0,83.1,82.5,87.0,32.891,68,2),'KOR':(90.3,82.1,80.5,82.4,83.9,50.500,55,5),
 'CHN':(90.3,81.2,78.5,80.4,82.9,44.677,58,7),'SWE':(91.6,81.1,81.3,74.9,82.2,24.168,55,3),'JPN':(85.0,82.4,81.6,81.5,82.1,28.550,48,4),
 'ITA':(87.2,80.1,80.0,77.0,81.1,38.977,42,8),'SCO':(88.3,79.5,85.1,74.9,80.8,41.527,53,10),'NOR':(86.7,80.3,76.3,76.4,79.9,39.809,46,9),
 'TUR':(86.3,73.0,79.7,75.7,78.7,41.123,43,5),'USA':(85.8,76.3,77.5,68.2,77.0,37.732,53,12),'DEN':(82.2,77.8,76.3,70.6,76.6,35.495,49,11),
 'AUS':(75.8,60.7,75.2,60.5,69.1,61.755,27,13)}
# ECC 2025 men -> WMCC 2026 scale, via the nations in both events
ECC = {'SUI':(89.5,19.450),'SWE':(88.0,22.463),'SCO':(87.8,16.756),'GER':(86.2,28.688),'ITA':(86.0,22.169),'CZE':(83.7,29.419),'NOR':(80.0,39.325),'POL':(77.9,41.756)}
off = st.mean(M[c][4] for c in ECC) - st.mean(v[0] for v in ECC.values())
ratio = st.mean(M[c][5] for c in ECC) / st.mean(v[1] for v in ECC.values())
den = (78.8, 74.5, 71.5, 74.0, 76.0)
M['DEN'] = tuple(round(x + off, 1) for x in den) + (round(34.819 * ratio, 1), None, 13.2)  # 9th of 10 at ECC -> same relative place in a 13-team field
print(f'ECC->WMCC calibration: shot % {off:+.2f}, DSC x{ratio:.3f} -> DEN men {M["DEN"]}', file=sys.stderr)

DA = {'SCO':'Skotland','SWE':'Sverige','CAN':'Canada','SUI':'Schweiz','ITA':'Italien','USA':'USA','JPN':'Japan','CHN':'Kina','KOR':'Sydkorea',
      'GER':'Tyskland','CZE':'Tjekkiet','NOR':'Norge','POL':'Polen','DEN':'Danmark','TUR':'Tyrkiet','AUS':'Australien'}
N = {
 'SWE':(['Viktor','Johan','Anton','Gustav','Linus','Hugo'],['Elin','Maja','Ebba','Klara','Saga','Alva'],['Lindgren','Bergström','Holm','Ekström','Sandberg','Nyqvist']),
 'SCO':(['Fraser','Hamish','Angus','Lachlan','Calum','Murray'],['Isla','Eilidh','Morag','Kirsty','Ailsa','Fiona'],['MacLeod','Munro','Sinclair','Drummond','Ritchie','Baird']),
 'CAN':(['Tyler','Logan','Brett','Owen','Cole','Jordan'],['Brooke','Taylor','Kaitlyn','Morgan','Paige','Jenna'],['Boucher','Tremblay','Leclerc','Gagnon','Pelletier','Kowalchuk']),
 'SUI':(['Luca','Nico','Jonas','Fabian','Reto','Silvan'],['Lara','Nina','Jana','Alina','Seraina','Céline'],['Brunner','Gerber','Zurbriggen','Baumann','Steiner','Fuchs']),
 'ITA':(['Matteo','Davide','Lorenzo','Simone','Andrea','Federico'],['Giulia','Chiara','Martina','Elisa','Sara','Arianna'],['Ghedina','Menardi','Dibona','De Zordo','Pompanin','Caldart']),
 'USA':(['Kyle','Jake','Ryan','Tanner','Brady','Mason'],['Megan','Abby','Hailey','Kelsey','Rachel','Emma'],['Olson','Lindquist','Nelson','Swanson','Carlson','Bergman']),
 'JPN':(['Haruto','Daiki','Ren','Sota','Yuto','Kenta'],['Haruka','Yui','Sakura','Mio','Aoi','Nanami'],['Tanaka','Sato','Nakamura','Kobayashi','Ito','Watanabe']),
 'CHN':(['Wei','Yang','Hao','Lei','Peng','Jie'],['Ying','Jing','Min','Lin','Yan','Xin'],['Zhang','Liu','Chen','Zhao','Sun','Zhou']),
 'KOR':(['Jiho','Minjun','Seojun','Hyun','Doyun','Yejun'],['Soyeon','Seoyeon','Jiwoo','Hayoon','Minseo','Yuna'],['Park','Lee','Choi','Jung','Kang','Cho']),
 'GER':(['Lukas','Felix','Jonas','Moritz','Tobias','Florian'],[],['Weber','Hoffmann','Bauer','Richter','Wolf','Krüger']),
 'CZE':(['Jakub','Tomáš','Ondřej','Petr','Matěj','Vojtěch'],[],['Novák','Dvořák','Svoboda','Procházka','Kučera','Veselý']),
 'NOR':(['Sander','Eirik','Henrik','Jonas','Sindre','Øyvind'],['Ingrid','Sunniva','Thea','Marit','Silje','Kaja'],['Haugen','Solberg','Lie','Berge','Moen','Dahl']),
 'POL':(['Kacper','Michał','Paweł','Tomasz','Jakub','Mateusz'],[],['Kowalski','Wiśniewski','Wójcik','Kamiński','Zieliński','Lewandowski']),
 'DEN':(['Mikkel','Rasmus','Frederik','Emil','Jonas','Oliver'],['Freja','Ida','Sofie','Clara','Emma','Maja'],['Kjær','Lund','Bech','Winther','Dalsgaard','Thomsen']),
 'TUR':([],['Elif','Zeynep','Defne','Ece','Selin','Ayşe'],['Aksoy','Demir','Şahin','Çelik','Arslan','Kaya']),
 'AUS':([],['Chloe','Mia','Sophie','Grace','Lily','Ruby'],['Morrison','Kelly','Hughes','Bennett','Sharpe','Doyle']),
}
OLD = {'SWE','SCO','SUI','NOR','ITA','GER','CAN','USA','JPN'}  # existing ids n_xxx stay valid for saved careers and tournaments
clamp = lambda v, a, b: max(a, min(b, v))
zs = lambda xs: (lambda m, s: [(x - m) / s for x in xs])(st.mean(xs), st.pstdev(xs))
allrows = [v for v in M.values()] + [v for v in W.values()]
pos_m = [st.mean(r[i] for r in allrows) for i in range(4)]; pos_s = [st.pstdev(r[i] for r in allrows) for i in range(4)]
zpos = lambda r, i: (r[i] - pos_m[i]) / pos_s[i]
R = lambda z: clamp(round(8.4 + 1.05 * z), 5, 10)
def build(D, g, ev):
    cs = list(D); dsc = dict(zip(cs, (-z for z in zs([D[c][5] for c in cs]))))
    fe = {c: D[c][6] for c in cs if D[c][6] is not None}; fz = dict(zip(fe, zs(list(fe.values()))))
    n = len(cs); pz = {c: (0.5 - (D[c][7] - 1) / (n - 1)) / 0.289 for c in cs}
    out = []
    for c in sorted(cs, key=lambda c: D[c][7]):
        r = D[c]; hz = [zpos(r, i) for i in range(4)]; dz = [0.7 * z + 0.3 * dsc[c] for z in hz]
        tz = 0.5 * fz[c] + 0.5 * pz[c] if c in fz else pz[c]
        first, last = N[c][0 if g == 'm' else 1], N[c][2]; h = sum(map(ord, c + g)) % 6
        pl = []
        for i in range(4):
            fn, ln = first[(h + i) % 6], last[(h + i * 5) % 6]
            pl.append({'n': (ln + ' ' + fn) if c in ('CHN', 'KOR') else (fn + ' ' + ln), 'draw': R(dz[i]), 'hit': R(hz[i])})
        d = round(st.mean(p['draw'] for p in pl)); hh = round(st.mean(p['hit'] for p in pl)); sw = round((d + hh) / 2)
        for p in pl: p['sweep'] = sw
        gap = st.mean(dz) - st.mean(hz); style = 'def' if gap > 0.2 else 'off' if gap < -0.2 else 'bal'
        place = 'nr. 9 af 10 ved EM 2025' if (g == 'm' and c == 'DEN') else 'nr. %d ved %s' % (r[7], ev)
        tid = ('n_' if g == 'm' else 'w_') + ('sve' if (g == 'm' and c == 'SWE') else c.lower())
        out.append({'id': tid, 'nat': 1, 'g': g, 'name': DA[c], 'skip': pl[3]['n'], 'style': style, 'draw': d, 'hit': hh, 'sweep': sw,
                    'tac': R(tz), 'note': (place[0].upper() + place[1:] + '. Skudprocent ' + ('%.1f' % (den[4] if (g == 'm' and c == 'DEN') else r[4])).replace('.', ',') + '.'), 'pl': pl})
    return out
teams = build(M, 'm', 'VM 2026') + build(W, 'w', 'VM 2026')
open(sys.argv[1] if len(sys.argv) > 1 else 'natteams.js', 'w', encoding='utf-8').write(',\n'.join(' ' + json.dumps(t, ensure_ascii=False, separators=(',', ':')).replace('"', "'") for t in teams))
rating = lambda t: (t['draw'] * 1.2 + t['hit'] + t['sweep'] * 0.6 + t['tac']) / 3.8
for t in teams:
    print(f"{t['id']:6} {t['name']:10} {t['style']} d{t['draw']:>2} h{t['hit']:>2} s{t['sweep']:>2} t{t['tac']:>2} R{rating(t):4.1f} | " + ', '.join(f"{p['n']} {p['draw']}/{p['hit']}" for p in t['pl']))
