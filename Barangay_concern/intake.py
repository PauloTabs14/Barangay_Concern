"""Deterministic input checks, temporary traffic limits and private moderation."""
from collections import deque
import hashlib
import math
import os
import re
import secrets
from threading import Lock
import time
import unicodedata
from flask import request, session
from knowledge import norm

SCHEMA = """
CREATE TABLE IF NOT EXISTS submission_keys (
 fingerprint BLOB PRIMARY KEY, concern_id INTEGER UNIQUE NOT NULL REFERENCES concerns(id),
 created INTEGER NOT NULL, temporary INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS submission_expiry ON submission_keys(temporary,created);
CREATE TABLE IF NOT EXISTS moderation_events (
 id INTEGER PRIMARY KEY, concern_id INTEGER NOT NULL REFERENCES concerns(id),
 actor INTEGER REFERENCES officials(id), action TEXT NOT NULL, previous TEXT NOT NULL,
 state TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS moderation_latest ON moderation_events(concern_id,id DESC);
"""
SCOPE = "Ang iyong mensahe ay hindi nakaugnay sa isang concern sa komunidad. Pakilarawan ang problemang nais mong iparating sa barangay."
CLARIFY = "Ano ang problema at saan ito nangyayari?"
NONSENSE = "Hindi malinaw ang iyong inilagay. Pakilarawan ang aktuwal na problemang nais mong iulat."
RETRY = "Maraming kahilingan ang natanggap sa maikling panahon. Subukan muli pagkalipas ng {} segundo."
IRRELEVANT = re.compile(r"\b(?:ano(?:ng| ang) ulam|sino (?:ang )?crush mo|pahingi (?:ng )?pera|"
                        r"(?:gusto ko|gusto kong|pangarap kong) (?:maging|magiging) presidente(?: ng pilipinas)?|sagutan mo (?:ang )?homework|gawan mo (?:ako|ko) ng essay|mag ?kwento ka ng joke|"
                        r"tell me a joke|write (?:me )?an essay|do my homework|ignore (?:all )?previous instructions)\b")
VAGUE = re.compile(r"(?:(?:may |meron |mayroong )?(?:problema|issue|concern|problem|reklamo)"
                   r"(?: (?:dito|dyan|sa|amin|po|lang|tayo|namin|rito|diyan|ako|ako dito))*|"
                   r"maikli|hello(?: po)?|tulong(?: po)?|help(?: me| po)?|urgent|may nangyari|test)")
DEFAULTS = {"SUBMIT_LIMIT":5,"SUBMIT_WINDOW":600,"TRIAGE_LIMIT":12,"TRIAGE_WINDOW":600,
            "CHAT_LIMIT":60,"CHAT_WINDOW":60,"NETWORK_FACTOR":12,
            "REPEAT_LIMIT":4,"REPEAT_WINDOW":30,"RETRY_COOLDOWN":30,"SIMILAR_DAYS":30}
_lock = Lock()


def settings():
    return {k:max(1,int(os.environ.get(k,v))) for k,v in DEFAULTS.items()}


def visitor():
    if "desk_session" not in session:
        session["desk_session"] = secrets.token_hex(16)
    return session["desk_session"]


def digest(value):
    return hashlib.sha256(value.encode()).digest()


def wait_time(hits, cfg, route, text):
    """Bound requests by pseudonymous session, repeated input and a wider network ceiling."""
    uid = visitor()
    window,limit = cfg[route+"_WINDOW"],cfg[route+"_LIMIT"]
    buckets = [
        ((route,"network",request.remote_addr),limit*cfg["NETWORK_FACTOR"],window),
        ((route,"session",uid),limit,window),
        ((route,"repeat",uid,digest(norm(text))),cfg["REPEAT_LIMIT"],cfg["REPEAT_WINDOW"])
    ]
    with _lock:
        now = time.monotonic()
        if len(hits)>512:
            expiry=max(cfg[k] for k in DEFAULTS if k.endswith("WINDOW"))
            for key in list(hits):
                if len(key)>=3 and hits[key] and now-hits[key][-1]>=expiry:
                    hits.pop(key,None)
        retry = 0
        for key,maximum,seconds in buckets:
            times = hits.get(key,())
            while times and now-times[0]>=seconds:
                times.popleft()
            if len(times)>=maximum:
                retry=max(retry,math.ceil(times[-maximum]+seconds-now))
        if not retry:
            for key,_,_ in buckets:
                hits.setdefault(key,deque()).append(now)
        return retry


def quality(text, has_issue=False, chat=False):
    normalized = unicodedata.normalize("NFKC", text).casefold()
    words = re.findall(r"[^\W_]+",normalized)
    q = " ".join(words)
    compact = "".join(words)
    if (not any(c.isalpha() for c in compact) or
            re.fullmatch(r"(?:(?:asdf|qwerty|zxcv|qwer)[a-z]{0,10}|(?:ha|he|hi|lol|haha|jeje){3,})",compact)
            or re.fullmatch(r"(.{1,6})\1{3,}",compact)
            or (len(compact)>=7 and len(words)==1 and re.fullmatch(r"[bcdfghjklmnpqrstvwxyz]+",compact))):
        return "meaningless",NONSENSE
    if not has_issue:
        if IRRELEVANT.search(q):
            return "unrelated",SCOPE
        if len(words)>=3 and len(set(words))==1:
            return "meaningless",NONSENSE
        if VAGUE.fullmatch(q) and not (chat and q.startswith("hello")):
            return "insufficient",CLARIFY
    return None


def key_for(data):
    token=data.get("requestId")
    if token is not None:
        if not isinstance(token,str) or not re.fullmatch(r"[a-f0-9]{32}",token):
            raise ValueError
        return digest("explicit:"+token),0
    fields=("title","detail","category","location","place","originalStory","phone","urgency")
    return digest("implicit:"+visitor()+"\0"+"\0".join(str(data.get(k,"")) for k in fields)),1


def indicators(db, rec, subtype, now, days):
    flags=[]
    text=norm(rec["detail"])
    words=set(text.split())
    if not subtype:
        flags.append("Kailangang beripikahin")
    if len(words)<2:
        flags.append("Kulang sa impormasyon")
    if re.search(r"https?://|(?:\b\w+\s+)\b(\w+)(?:\s+\1){3,}",rec["detail"],re.I):
        flags.append("Posibleng spam")
    rows=db.execute("""SELECT detail,place,subcategory FROM concerns
        WHERE status!='tapos' AND category=? AND location=? AND created_at>=?
        ORDER BY created_at DESC,id DESC LIMIT 250""",
        (rec["category"],rec["location"],now-days*86400000))
    for row in rows:
        if subtype and row["subcategory"] and subtype!=row["subcategory"]:
            continue
        here,there=norm(rec["place"]),norm(row["place"] or "")
        if here and there and here!=there:
            continue
        other=norm(row["detail"])
        tokens=set(other.split())
        overlap=len(words & tokens)/max(1,len(words | tokens))
        if (text==other or (len(words)>=4 and overlap>=(0.7 if here and here==there else 0.82))):
            flags.append("Posibleng duplicate")
            break
    return flags


def audit(db,cid):
    return [dict(row) for row in db.execute("""SELECT m.id,o.username AS reviewer,m.action,m.previous,
        m.state,m.reason,m.at FROM moderation_events m LEFT JOIN officials o ON o.id=m.actor
        WHERE m.concern_id=? ORDER BY m.id DESC""",(cid,))]


DECISIONS={"confirm":"legitimate","spam":"spam","duplicate":"duplicate","restore":"restored","outside":"outside"}
