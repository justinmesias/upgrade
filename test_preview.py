"""Teacher 'Student view': see a class exactly as a student does, read-only."""
import json, time, sys, threading, http.server, functools, urllib.parse
from playwright.sync_api import sync_playwright
PUB, SHOTS = sys.argv[1:3]
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8787), functools.partial(http.server.SimpleHTTPRequestHandler, directory=PUB))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = 'http://127.0.0.1:8787/'; REF = 'xahtefavkxuzxyalzuif'
TEACHER = {"id": "t1", "email": "teacher@up.edu.ph", "full_name": "Prof T", "photo_url": None, "is_teacher": True}
STD = [{"min": m, "grade": g} for m, g in [[93,'1.00'],[90,'1.25'],[87,'1.50'],[84,'1.75'],[80,'2.00'],[75,'2.25'],[70,'2.50'],[65,'2.75'],[60,'3.00'],[55,'4.00']]]
C1 = {"id": "c1", "course": "Math 174", "section": "Lec 1", "archived": False, "term_id": None, "description": None,
      "release_running_grade": True, "missing_policy": "exclude", "transmutation": STD, "join_code": "ABC123", "join_open": False}
ROSTER = [{"id": "r1", "class_no": 1, "surname": "Reyes", "first_name": "Anna", "email": "anna@up.edu.ph", "status": "active"},
          {"id": "r2", "class_no": 2, "surname": "Cruz", "first_name": "Ben", "email": "ben@up.edu.ph", "status": "active"}]
ANNS = [{"id": "n1", "author_id": "t1", "title": "Welcome!", "body": "Hi", "links": [], "files": [], "pinned": False, "published": True, "created_at": "2026-12-01T00:00:00Z", "updated_at": None},
        {"id": "n2", "author_id": "t1", "title": "Secret draft", "body": "x", "links": [], "files": [], "pinned": False, "published": False, "created_at": "2026-12-02T00:00:00Z", "updated_at": None}]
MATS = [{"id": "m1", "class_id": "c1", "topic": "Week 1", "title": "Syllabus", "kind": "link", "url": "https://example.com", "published": True, "sort_order": 0, "created_at": "x"},
        {"id": "m2", "class_id": "c1", "topic": "Week 1", "title": "Answer key (hidden)", "kind": "link", "url": "https://example.com/k", "published": False, "sort_order": 1, "created_at": "x"}]
A1 = {"id": "a1", "class_id": "c1", "title": "Problem Set 1", "instructions": "Do it", "points": 20, "due_at": "2027-06-01T00:00:00Z", "close_at": None,
      "late_policy": "allow", "published": True, "accept_text": True, "accept_files": True, "allowed_types": ["pdf"], "max_files": 2, "links": [], "files": [], "created_at": "x"}
A2 = dict(A1, id="a2", title="Draft quiz", published=False)
SUBS = [{"id": "sb1", "assignment_id": "a1", "roster_id": "r1", "class_id": "c1", "submitted_at": "2026-12-20T00:00:00Z", "returned_at": None, "score": None,
         "text_answer": "Anna's answer", "files": [], "feedback": None}]
CATS = [{"id": "g1", "class_id": "c1", "name": "Long Exams", "weight": 60, "method": "points", "drop_lowest": 0, "sort_order": 0},
        {"id": "g2", "class_id": "c1", "name": "Exercises", "weight": 40, "method": "points", "drop_lowest": 0, "sort_order": 1}]
ITEMS = [{"id": "i1", "class_id": "c1", "category_id": "g1", "title": "Long Exam 1", "max_points": 100, "released": True, "bonus": None},
         {"id": "i2", "class_id": "c1", "category_id": "g1", "title": "Long Exam 2 (not released)", "max_points": 100, "released": False, "bonus": None},
         {"id": "i3", "class_id": "c1", "category_id": "g2", "title": "Exercise 1", "max_points": 20, "released": True, "bonus": None}]
SCORES = [{"roster_id": "r1", "item_id": "i1", "points": 82, "excused": False}, {"roster_id": "r1", "item_id": "i2", "points": 40, "excused": False},
          {"roster_id": "r1", "item_id": "i3", "points": 18, "excused": False},
          {"roster_id": "r2", "item_id": "i1", "points": 95, "excused": False}, {"roster_id": "r2", "item_id": "i3", "points": 19, "excused": False}]
ok = []
def check(l, c): ok.append(bool(c)); print(('PASS  ' if c else 'FAIL  ') + l)
with sync_playwright() as p:
    b = p.chromium.launch(); page = b.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
    errs = []; writes = []; page.on('pageerror', lambda e: errs.append(str(e)))
    def api(route):
        req = route.request; u = urllib.parse.unquote(req.url)
        single = 'vnd.pgrst.object' in (req.headers.get('accept') or '')
        def send(body):
            if single: body = (body[0] if body else None) if isinstance(body, list) else body
            route.fulfill(status=200, content_type='application/json', body=json.dumps(body))
        if req.method == 'HEAD':
            return route.fulfill(status=200, headers={"content-range": "0-1/2", "content-type": "application/json", "access-control-allow-origin": "*", "access-control-expose-headers": "content-range"}, body='')
        if req.method != 'GET' and '/rpc/' not in u:
            writes.append(req.method + ' ' + u); return route.fulfill(status=201, content_type='application/json', body='[]')
        def eq(f):
            import re
            m = re.search(r'[?&]' + f + r'=eq\.([^&]+)', u); return m.group(1) if m else None
        if '/rpc/' in u:
            if 'km_my_access' in u: return send({"admin": True, "teacher": True, "pending": 0})
            if 'class_grades' in u: return send([])
            return send([])
        if '/profiles' in u: return send(TEACHER)
        if '/class_teachers' in u: return send([{"classes": C1}])
        if '/classes' in u: return send(C1 if 'id=eq' in u else [C1])
        if '/announcement_classes' in u: return send([{"announcement_id": "n1", "classes": {"section": "Lec 1"}}, {"announcement_id": "n2", "classes": {"section": "Lec 1"}}])
        if '/announcements' in u: return send(ANNS)
        if '/materials' in u: return send(MATS)
        if '/assignments' in u:
            if eq('id'): return send({"a1": A1, "a2": A2}[eq('id')])
            return send([A1, A2])
        if '/submissions' in u:
            s = SUBS
            if eq('assignment_id'): s = [x for x in s if x['assignment_id'] == eq('assignment_id')]
            if eq('roster_id'): s = [x for x in s if x['roster_id'] == eq('roster_id')]
            return send(s)
        if '/grade_overrides' in u: return send([])
        if '/grade_categories' in u: return send(CATS)
        if '/grade_items' in u: return send(ITEMS)
        if '/scores' in u:
            s = SCORES
            if eq('roster_id'): s = [x for x in s if x['roster_id'] == eq('roster_id')]
            return send([{k: v for k, v in x.items() if k != 'roster_id'} for x in s])
        if '/roster' in u: return send(ROSTER)
        return send([])
    page.route(f'https://{REF}.supabase.co/**', api)
    page.goto(URL)
    sess = {"access_token": "x", "refresh_token": "y", "token_type": "bearer", "expires_in": 3600, "expires_at": int(time.time()) + 3600,
            "user": {"id": "t1", "email": TEACHER['email'], "aud": "authenticated"}}
    page.evaluate(f"localStorage.setItem('sb-{REF}-auth-token', {json.dumps(json.dumps(sess))})")
    page.goto(URL + '#/class/c1/stream'); page.reload(); page.wait_for_timeout(1500)
    check('Teacher sees the draft announcement normally', 'Secret draft' in page.inner_text('#tab-body'))
    check('"Student view" button is on the class page', page.locator('#pv-open').count() == 1)
    page.click('#pv-open'); page.wait_for_timeout(500)
    opts = page.eval_on_selector_all('#pv-who option', 'e => e.map(x => x.textContent)')
    check(f'Picker lists a new student + the class list: {opts}', opts[0].startswith('A new student') and '1. Reyes, Anna' in opts and '2. Cruz, Ben' in opts)
    page.select_option('#pv-who', 'r1'); page.click('#pv-form button[value=ok]'); page.wait_for_timeout(900)
    bar = page.inner_text('.pv-bar') if page.locator('.pv-bar').count() else ''
    check(f'Banner shows whose view it is', 'Student view' in bar and 'Reyes, Anna' in bar)
    tabs = page.eval_on_selector_all('.tab', 'e => e.map(x => x.textContent)')
    check(f'Student tabs only: {tabs}', tabs == ['Stream', 'Materials', 'Assignments', 'My grades'])
    t = page.inner_text('#tab-body')
    check('Draft announcement is hidden; published one shows', 'Secret draft' not in t and 'Welcome!' in t)
    check('No teacher buttons (New / Edit / Delete)', page.locator('#new-ann, [data-act=edit], [data-act=del]').count() == 0)
    page.screenshot(path=f'{SHOTS}/preview-stream.png')
    page.click('.tab >> text=Materials'); page.wait_for_timeout(700); t = page.inner_text('#tab-body')
    check('Hidden material is hidden', 'Syllabus' in t and 'Answer key' not in t and page.locator('#new-mat').count() == 0)
    page.click('.tab >> text=Assignments'); page.wait_for_timeout(700); t = page.inner_text('#tab-body')
    check('Draft assignment hidden; Anna\'s status shows "Turned in"', 'Problem Set 1' in t and 'Draft quiz' not in t and 'Turned in' in t and 'to grade' not in t)
    page.click('text=Problem Set 1'); page.wait_for_timeout(900); t = page.inner_text('#tab-body')
    check('Assignment page shows Anna\'s own answer', page.input_value('#w-text') == "Anna's answer")
    check('…but read-only: Turn in, answer box and Add file are disabled', page.is_disabled('#w-turnin') and page.is_disabled('#w-text') and page.is_disabled('#w-add'))
    check('…with a note that turning in is off', 'turning in is off' in t)
    page.screenshot(path=f'{SHOTS}/preview-assignment.png')
    page.goto(URL + '#/class/c1/work/a2'); page.wait_for_timeout(800)
    check('Draft assignment link says not available in student view', "isn't available" in page.inner_text('#tab-body'))
    page.goto(URL + '#/class/c1/grades'); page.wait_for_timeout(900); t = page.inner_text('#tab-body')
    # released only: LE 82 (w60), Ex 18/20 = 90 (w40) -> 85.20 -> 1.75
    check(f'My grades: released items only, standing 85.2% → 1.75', '85.2%' in t and '1.75' in t and 'not released' not in t)
    check('Per-component percent shown like for students', 'you: 82%' in t and 'you: 90%' in t)
    check('What if…? calculator shows', page.locator('.whatif').count() == 1)
    href = page.get_attribute('.contact-card a[href*="book.html"]', 'href') if page.locator('.contact-card').count() else ''
    check('Messenger link goes to m.me/ijustinjoylife', page.locator('.contact-card a[href="https://m.me/ijustinjoylife"]').count() == 1)
    check('Help line with the consultation booking link shows on My grades', 'Got questions or concerns' in t and href == 'https://cv.justinmesias.com/book.html')
    page.screenshot(path=f'{SHOTS}/preview-grades.png', full_page=True)
    page.click('#pv-change'); page.wait_for_timeout(400); page.select_option('#pv-who', 'r2'); page.click('#pv-form button[value=ok]'); page.wait_for_timeout(900)
    t = page.inner_text('#tab-body')
    # Ben: LE 95, Ex 19/20 = 95 -> 95 -> 1.00
    check(f'Switch to Ben: 95% → 1.00', '95%' in t and '1.00' in t and 'Cruz, Ben' in page.inner_text('.pv-bar'))
    page.click('#pv-change'); page.wait_for_timeout(400); page.select_option('#pv-who', ''); page.click('#pv-form button[value=ok]'); page.wait_for_timeout(900)
    t = page.inner_text('#tab-body')
    check('New student: no scores, standing shows —', '—' in t and '%' not in t.split('Long Exams')[0].replace('of grade', ''))
    page.goto(URL + '#/class/c1/people'); page.wait_for_timeout(800)
    check('People tab is not reachable in student view (goes to Stream)', page.url.endswith('/stream'))
    page.click('#pv-exit'); page.wait_for_timeout(900)
    check('Exit returns to teacher view (draft visible, banner gone)', page.locator('.pv-bar').count() == 0 and 'Secret draft' in page.inner_text('#tab-body'))
    page.click('#pv-open'); page.wait_for_timeout(400); page.select_option('#pv-who', 'r1'); page.click('#pv-form button[value=ok]'); page.wait_for_timeout(800)
    page.goto(URL + '#/'); page.wait_for_timeout(900)
    page.goto(URL + '#/class/c1/stream'); page.wait_for_timeout(900)
    check('Leaving the class ends student view automatically', page.locator('.pv-bar').count() == 0 and 'Secret draft' in page.inner_text('#tab-body'))
    check(f'Nothing written to the database, no JS errors {writes} {errs}', not writes and not errs)
    b.close()
print(f'{sum(ok)}/{len(ok)} passed')
