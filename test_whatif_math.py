"""Cross-check: the What-if calculator's formula (app.js standingOf) gives the same standing and grade
as the database's compute_grades() on 300 random gradebooks (drop lowest, average/points, missing
policy, excused, extra credit, empty categories, weights under 100)."""
import json, random, subprocess, sys, uuid, psycopg
DSN = sys.argv[1]
src = open('app/app.js').read()
js = src[src.index('  function standingOf'):src.index('  function whatIf')]
open('/tmp/wf_formula.js', 'w').write(js + "\nconst d=JSON.parse(require('fs').readFileSync(0,'utf8'));\n"
  "process.stdout.write(JSON.stringify(d.map(x=>standingOf(x.C,x.I,x.S,x.missing,x.trans,{},{}))));")
db = psycopg.connect(DSN, autocommit=True)
owner = db.execute("select id from public.profiles where is_teacher limit 1").fetchone()[0]
STD = [[93,'1.00'],[90,'1.25'],[87,'1.50'],[84,'1.75'],[80,'2.00'],[75,'2.25'],[70,'2.50'],[65,'2.75'],[60,'3.00'],[55,'4.00']]
random.seed(int(sys.argv[2]) if len(sys.argv) > 2 else 7); cases = []; expect = []
for n in range(300):
    missing = random.choice(['exclude', 'zero'])
    trans = [{"min": m, "grade": g} for m, g in STD]
    cid = db.execute("insert into public.classes(course,section,owner_id,missing_policy,transmutation) values ('Math 10',%s,%s,%s,%s) returning id",
                     (f'W{n}', owner, missing, json.dumps(trans))).fetchone()[0]
    rid = db.execute("insert into public.roster(class_id,class_no,surname,email) values (%s,1,'X','x@up.edu.ph') returning id", (cid,)).fetchone()[0]
    C, I, S = [], [], {}
    for k in range(random.randint(1, 4)):
        g = dict(name=f'G{k}', weight=random.choice([0, 10, 15, 20, 25, 40, 60]), method=random.choice(['points', 'average']),
                 drop_lowest=random.choice([0, 0, 1]), sort_order=k)
        g['id'] = str(db.execute("insert into public.grade_categories(class_id,name,weight,method,drop_lowest,sort_order) values (%s,%s,%s,%s,%s,%s) returning id",
                                 (cid, g['name'], g['weight'], g['method'], g['drop_lowest'], k)).fetchone()[0])
        C.append(g)
        for j in range(random.randint(0, 4)):
            bonus = random.choice([None, None, None, None, 'category', 'overall'])
            mx = random.choice([10, 20, 50, 100])
            iid = str(db.execute("insert into public.grade_items(class_id,category_id,title,max_points,released,bonus) values (%s,%s,'i',%s,true,%s) returning id",
                                 (cid, g['id'], mx, bonus)).fetchone()[0])
            I.append(dict(id=iid, category_id=g['id'], max_points=mx, bonus=bonus))
            r = random.random()
            if r < 0.15: continue                                   # no score
            ex = r < 0.22
            pts = None if ex else round(random.uniform(0, 5 if bonus else mx), 2)
            db.execute("insert into public.scores(item_id,roster_id,class_id,points,excused) values (%s,%s,%s,%s,%s)", (iid, rid, cid, pts, ex))
            S[iid] = dict(points=pts, excused=ex)
    p, g, det = db.execute("select percent, up_grade, breakdown from public.compute_grades(%s,true)", (cid,)).fetchone()
    expect.append((None if p is None else float(p), g, [(d['category'], float(d['percent'])) for d in det]))
    cases.append(dict(C=C, I=I, S=S, missing=missing, trans=trans))
out = json.loads(subprocess.run(['node', '/tmp/wf_formula.js'], input=json.dumps(cases), capture_output=True, text=True, check=True).stdout)
def det_ok(e, o):   # per-component percents (used by the teacher's Student view)
    od = [(d['category'], d['percent']) for d in o.get('det', [])]
    return len(e) == len(od) and all(a[0] == b[0] and abs(a[1] - b[1]) < 0.005 for a, b in zip(e, od))
bad = [(i, e, o) for i, (e, o) in enumerate(zip(expect, out)) if (e[0] is None) != (o['pct'] is None) or (e[0] is not None and (abs(e[0] - o['pct']) > 0.005 or e[1] != o['grade'])) or not det_ok(e[2], o)]
print(f"{300 - len(bad)}/300 random gradebooks match the database exactly")
for b in bad[:5]: print('  MISMATCH', b)
db.execute("delete from public.classes where section like 'W%%'")
sys.exit(1 if bad else 0)
