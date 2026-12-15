"""Append-only knowledge revisions and public retrieval. No concern queries."""
import concern_scope as scope
import json
import re
from datetime import date, datetime, timezone, timedelta
from difflib import SequenceMatcher

ZONE = timezone(timedelta(hours=8))
CATEGORIES = ["Barangay Clearance","Certificate of Residency","Certificate of Indigency",
              "Barangay Business Clearance","Community Concern Reporting","Private Concern Tracking",
              "Katarungang Pambarangay","Lupon Tagapamayapa","Barangay Office Information",
              "Emergency and Public Safety","General Barangay FAQs"]
LIMITS = dict(title=120,category=80,question=250,alternatives=600,keywords=300,answer=900,
              requirements=600,fee=160,duration=160,office=200,online=220,source=350,due=10)
SCHEMA = """
CREATE TABLE IF NOT EXISTS knowledge_articles (
 id INTEGER PRIMARY KEY, created_by INTEGER NOT NULL REFERENCES officials(id), created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS knowledge_versions (
 article INTEGER NOT NULL REFERENCES knowledge_articles(id), revision INTEGER NOT NULL,
 content TEXT NOT NULL, action TEXT NOT NULL, state TEXT NOT NULL,
 actor INTEGER NOT NULL REFERENCES officials(id), updated INTEGER NOT NULL,
 verified_by INTEGER REFERENCES officials(id), verified_at INTEGER, due TEXT NOT NULL,
 PRIMARY KEY(article,revision)
);
CREATE INDEX IF NOT EXISTS kb_state_due ON knowledge_versions(state,due);
"""
LATEST = """SELECT v.* FROM knowledge_versions v WHERE NOT EXISTS
 (SELECT 1 FROM knowledge_versions n WHERE n.article=v.article AND n.revision>v.revision)"""


def today():
    return datetime.now(ZONE).date().isoformat()


def article(row):
    expired = bool(row["due"] and row["due"] <= today())
    return dict(json.loads(row["content"]), id=row["article"], revision=row["revision"],
                state=row["state"], verifiedAt=row["verified_at"], updated=row["updated"],
                needsReview=expired and row["state"]!="archived")


def listing(db):
    return [dict(a,excluded=not scope.eligible(a)) for a in (article(r) for r in db.execute(LATEST+" ORDER BY updated DESC,article DESC"))]


def revisions(db, key):
    return [dict(article(r),excluded=not scope.eligible(json.loads(r["content"])),actor=r["username"],action=r["action"]) for r in db.execute(
        """SELECT v.*,o.username FROM knowledge_versions v JOIN officials o ON o.id=v.actor
        WHERE article=? ORDER BY revision DESC""",(key,))]


def update(db, data, actor, now, sensitive):
    action, key, revision = (data.get(k) for k in ("action","id","revision"))
    if type(key)!=int or not 0<=key<2**63 or type(revision)!=int:
        raise ValueError("invalid_input")
    row = db.execute("SELECT * FROM knowledge_versions WHERE article=? ORDER BY revision DESC LIMIT 1",
                     (key,)).fetchone()
    if (key and not row) or revision != (row["revision"] if row else 0):
        raise ValueError("stale")
    state = row["state"] if row else None
    verified, at = (row["verified_by"],row["verified_at"]) if row else (None,None)
    if action=="save":
        fields=data.get("content")
        if not isinstance(fields,dict) or set(fields)-LIMITS.keys():
            raise ValueError("invalid_input")
        content={}
        for k,limit in LIMITS.items():
            value=fields.get(k,"")
            if (not isinstance(value,str) or len(value)>limit or sensitive(value)
                    or re.search(r"[\x00-\x08\x0b-\x1f\x7f]",value)):
                raise ValueError("unsafe_content")
            content[k]=value.strip()
        if not content["title"] or content["category"] not in CATEGORIES:
            raise ValueError("invalid_input")
        if content["due"]:
            try:
                content["due"]=date.fromisoformat(content["due"]).isoformat()
            except ValueError:
                raise ValueError("invalid_date")
        state,verified,at="draft",None,None
        if not key:
            key=db.execute("INSERT INTO knowledge_articles(created_by,created_at) VALUES (?,?)",
                           (actor,now)).lastrowid
    else:
        if not row or data.get("confirmed") is not True:
            raise ValueError("invalid_action")
        content=json.loads(row["content"])
        if action in ("verify","publish"):
            source=content["source"]
            if (len(content["question"])<5 or len(content["answer"])<10 or len(source)<12
                    or len(set(source.casefold()))<6 or len(source.split())<2
                    or re.search(r"(?i)\b(?:tbd|placeholder|unknown|unverified)\b|file:|[a-z]:\\",source)
                    or content["due"]<=today()):
                raise ValueError("review_required")
        if action=="verify" and state in ("draft","verified","withdrawn"):
            state,verified,at="verified",actor,now
        elif action=="publish" and state=="verified" and verified:
            state="published"
        elif action=="unpublish" and state=="published":
            state="withdrawn"
        elif action=="archive" and state!="archived":
            state="archived"
        else:
            raise ValueError("invalid_action")
    if action not in ("archive","unpublish") and not scope.eligible(content):
        raise ValueError("outside_scope")
    db.execute("INSERT INTO knowledge_versions VALUES (?,?,?,?,?,?,?,?,?,?)",
               (key,revision+1,json.dumps(content),action,state,actor,now,verified,at,content["due"]))
    return key


def published(db):
    return [article(r) for r in db.execute(LATEST+"""
        AND v.state='published' AND v.verified_by IS NOT NULL AND v.verified_at IS NOT NULL
        AND v.due>?""",(today(),)) if scope.eligible(json.loads(r["content"]))]


def norm(s):
    return " ".join(re.findall(r"[a-z0-9ñ]+",s.lower()))


TOPICS = [
    r"clearance|brgy clr|kliy(e|a)rans",r"residen(cy|ce|sia|sya)|paninirahan",r"indigen(cy|t|ce|si)|indigency cert",
    r"business (?:permit|clearance)|biz clearance|clearance (?:sa |ng |para sa )?(?:negosyo|business)|negosyo|pangkabuhayan",r"report|ulat|ireport|magreport|reklamo|magreklamo|magrereklamo|maingay|complaint",
    r"tracking|subaybayan|ticket|track|status (?:ng |of )?(?:aking |my )?(?:concern|report|ulat)",
    r"katarungan|kaso|demanda|legal|dispute",r"lupon|tagapamayapa",
    r"barangay hall|opisina|office hours|bukas ang barangay",r"emergency|sunog|baha|nasusunog",r"faq"
]
STOP=set("sa ng mga may ko ang ano po ba barangay brgy paano how what is the a for to i can get mag kano much requirements bayad fee magkano kailangan gaano katagal saan yun yan naman please and do my at".split())


def topic(q):
    words=q.split()
    for i in (5,3,2,1,0,7,6,4,9,8,10):
        if re.search(r"\b(?:"+TOPICS[i]+r")\b",q):
            return i
    for i,word in [(0,"clearance"),(2,"indigency"),(1,"residency")]:
        if any(SequenceMatcher(None,w,word).ratio()>=.84 for w in words if len(w)>=6):
            return i
    return None


def rank(rows,q,t):
    terms=set(q.split())-STOP
    matches=[]
    for a in rows:
        category=CATEGORIES.index(a["category"])
        if t is not None and category!=t:
            continue
        phrases=[norm(p) for p in [a["question"],a["title"],*re.split(r"[;\n]",a["alternatives"])]]
        tags=set((" ".join(phrases)+" "+norm(a["keywords"])).split())-STOP
        overlap=terms & tags
        exact=q in phrases
        # Free-form FAQs need a substantial match. Service questions can rely
        # on the explicit topic; a shared generic term alone is insufficient.
        if t in (4,8,9) and not exact and not overlap:
            continue
        if (t is None or t==10) and not exact and (not overlap or len(overlap)<max(2,len(terms)*.6)):
            continue
        score=10*exact+len(overlap)/max(1,len(terms))
        matches.append((score,a))
    matches.sort(key=lambda pair:-pair[0])
    if t is None and matches:
        top=matches[0][0]
        if len({a["category"] for score,a in matches if score==top})>1:
            return []
        matches=[item for item in matches if item[0]==top]
    return [a for _,a in matches]


INTENTS = {
    "office": (r"saan|where|responsible office|tanggapan|pupunta","Tanggapan","Office")
}


def plain(text):
    return re.sub(r"\*\*|###|\x60","",text.replace("\\n","\n")).strip()


def reply(text, mode="general", **extras):
    return dict(text=plain(text),mode=mode,sources=[],suggestions=[],**extras)


def answer(rows,q,t,en):
    fields=[k for k,(pattern,*_) in INTENTS.items() if re.search(r"\b(?:"+pattern+r")\b",q)]
    specific=re.search(r"\b(walang|without|exempt|exception|minor|senior|valid id|deadline|schedule|hours|contact|number|phone|ordinance|ordinansa|opisyal|official|announcement|garantisado|guarantee|approved|legal deadline|telepono|oras ng opisina)\b",q)
    exact=lambda a:q in [norm(x) for x in [a["question"],*re.split(r"[;\n]",a["alternatives"])]]
    if specific:
        rows=[a for a in rows if exact(a)]
        fields=[]
    if not fields or (not specific and re.search(r"paano (?:po )?(?:kumuha|mag apply)|how (?:do i |to )?(?:get|apply)",q)):
        fields.insert(0,"answer")
    if fields==["answer"] and any(exact(a) for a in rows):
        rows=[a for a in rows if exact(a)]
    if t is None and rows:
        t=CATEGORIES.index(rows[0]["category"])
        rows=[a for a in rows if a["category"]==CATEGORIES[t]]
    title=CATEGORIES[t] if t is not None else ""
    lines,refs=[],{}
    missing=False
    if not rows and len(fields)>1 and "answer" in fields:
        fields.remove("answer")
        lines.append("Procedure - No verified information available." if en else "Paraan - Wala pang beripikadong impormasyon.")
    for key in fields:
        label=INTENTS[key][2 if en else 1] if key in INTENTS else ""
        values={a[key].casefold() for a in rows if a[key]}
        if len(values)>1:
            missing=True
            warning="Conflicting references." if en else "Magkaiba ang mga tala."
            lines.append((label+" - " if label else "")+warning)
            continue
        a=next((a for a in rows if a[key]),None)
        if not a or (a["id"] not in refs and len(refs)>=2):
            missing=True
            value="No verified information available." if en else "Wala pang beripikadong impormasyon."
        else:
            value=plain(a[key])
            refs[a["id"]]=dict(title=plain(a["title"]),source=plain(a["source"]),verifiedAt=a["verifiedAt"])
            if key=="requirements":
                value="\n"+"\n".join("• "+p.strip("-• ") for p in re.split("[;\n]",value) if p.strip())
        lines.append((label+" — " if label else "")+value)
    if not refs or missing:
        lines.append("Please confirm with Barangay Hall." if en else "Kumpirmahin ito sa Barangay Hall ng Sto. Niño.")
    result=reply("\n\n".join(([title] if title else [])+lines),"local" if refs else "unavailable")
    result["sources"]=list(refs.values())
    return result
