"""Private tracking uses an independent random bearer secret per new concern."""
import hashlib
import re
import secrets

SCHEMA = """
CREATE TABLE IF NOT EXISTS tracking_credentials (
 concern_id INTEGER PRIMARY KEY REFERENCES concerns(id),
 verifier BLOB NOT NULL UNIQUE, issued_at INTEGER NOT NULL, revoked_at INTEGER
);
CREATE TABLE IF NOT EXISTS resident_messages (
 id INTEGER PRIMARY KEY, concern_id INTEGER NOT NULL REFERENCES concerns(id),
 actor INTEGER NOT NULL REFERENCES officials(id), at INTEGER NOT NULL,
 message TEXT, withdrawal_of INTEGER UNIQUE REFERENCES resident_messages(id),
 CHECK ((message IS NULL) != (withdrawal_of IS NULL))
);
CREATE INDEX IF NOT EXISTS messages_by_report ON resident_messages(concern_id,id);
"""
ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
CODE = re.compile(f"[{ALPHABET}]{{28}}")
TICKET = re.compile(f"BRG-[0-9]{{6}}-[{ALPHABET}]{{4}}")
# Recognize issued codes pasted into free text before storage or AI processing.
PASTED = re.compile(rf"(?<![A-Z0-9])(?:[{ALPHABET}]{{4}}[- ]?){{6}}[{ALPHABET}]{{4}}(?![A-Z0-9])",
                    re.ASCII | re.IGNORECASE)
FAILURE = "Hindi tugma ang ticket number o private tracking code. Pakisuri ang iyong inilagay."


def digest(code):
    return hashlib.sha256(code.encode("ascii")).digest()


def issue(db, cid, now):
    raw = "".join(secrets.choice(ALPHABET) for _ in range(28))
    db.execute("INSERT INTO tracking_credentials(concern_id,verifier,issued_at) VALUES (?,?,?)",
               (cid, digest(raw), now))
    return "-".join(raw[i:i+4] for i in range(0,28,4))


def verify(db, data):
    if not isinstance(data,dict) or set(data) != {"ticket","code"}:
        return None
    ticket, code = data["ticket"], data["code"]
    if not all(isinstance(v,str) and len(v)<=64 and v.isascii() for v in (ticket,code)):
        return None
    ticket = ticket.strip().upper()
    raw = code.strip().upper().replace("-","").replace(" ","")
    if not TICKET.fullmatch(ticket) or not CODE.fullmatch(raw):
        return None
    row = db.execute("""SELECT c.id,c.ticket,c.category,c.location,c.created_at,c.status,c.privacy_status,
                               t.verifier FROM concerns c JOIN tracking_credentials t ON t.concern_id=c.id
                        WHERE c.ticket=? AND t.revoked_at IS NULL""", (ticket,)).fetchone()
    valid = secrets.compare_digest(digest(raw), row["verifier"] if row else bytes(32))
    return row if valid else None


def resident_view(db, row, locations):
    cid = row["id"]
    timeline = [dict(status=h["new_status"], at=h["changed_at"], cycle=h["resolution_cycle"],
                     reopened=h["event_type"]=="reopen")
                for h in db.execute("""SELECT new_status,changed_at,resolution_cycle,event_type
                    FROM concern_status_history WHERE concern_id=? AND changed_at IS NOT NULL
                    AND event_type NOT IN ('baseline','correction') ORDER BY id""", (cid,))]
    updates = [dict(at=m["at"],text=m["message"]) for m in db.execute("""
        SELECT at,message FROM resident_messages m WHERE concern_id=? AND message IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM resident_messages w WHERE w.withdrawal_of=m.id)
        ORDER BY id""", (cid,))]
    result = dict(ticket=row["ticket"], status=row["status"], createdAt=row["created_at"],
                  timeline=timeline, updates=updates,
                  lastUpdate=max([row["created_at"]]+[e["at"] for e in timeline+updates]),
                  resolvedAt=next((e["at"] for e in reversed(timeline) if e["status"]=="tapos"),None)
                  if row["status"]=="tapos" else None)
    if row["privacy_status"] != "restricted":
        result["category"] = row["category"]
        if row["location"] in locations:
            result["location"] = row["location"]
    return result


def record(db, row, actor, now, data, safe):
    cid = row["id"]
    if not db.execute("SELECT 1 FROM tracking_credentials WHERE concern_id=? AND revoked_at IS NULL",
                      (cid,)).fetchone():
        raise ValueError("unavailable")
    if data.get("confirmed") is not True:
        raise ValueError("confirmation_required")
    if set(data)=={"residentUpdate","confirmed"}:
        message = data["residentUpdate"]
        if (not isinstance(message,str) or len(message)>800 or len(message.strip())<5
                or re.search(r"[\x00-\x09\x0b-\x1f\x7f]",message)
                or not safe(message.strip(),row)):
            raise ValueError("invalid_message")
        db.execute("INSERT INTO resident_messages(concern_id,actor,at,message) VALUES (?,?,?,?)",
                   (cid,actor,now,message.strip()))
    elif set(data)=={"withdrawUpdate","confirmed"}:
        target = data["withdrawUpdate"]
        if type(target) is not int or not 0<target<2**63 or not db.execute("""
            SELECT 1 FROM resident_messages WHERE concern_id=? AND id=? AND message IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM resident_messages WHERE withdrawal_of=?)""",
            (cid,target,target)).fetchone():
            raise ValueError("invalid_message")
        db.execute("INSERT INTO resident_messages(concern_id,actor,at,withdrawal_of) VALUES (?,?,?,?)",
                   (cid,actor,now,target))
    else:
        raise ValueError("invalid_message")
    db.execute("UPDATE concerns SET revision=revision+1 WHERE id=?", (cid,))


def admin_history(db, cid, result):
    result["canMessage"] = bool(db.execute(
        "SELECT 1 FROM tracking_credentials WHERE concern_id=? AND revoked_at IS NULL",(cid,)).fetchone())
    for event in db.execute("""SELECT m.id,m.at,m.message,m.withdrawal_of,o.username
            FROM resident_messages m JOIN officials o ON o.id=m.actor
            WHERE m.concern_id=? ORDER BY m.id""",(cid,)):
        result["activity"].append(dict(group="resident", actor=event["username"], at=event["at"],
                                       message=event["message"], messageId=event["id"],
                                       withdrawn=event["withdrawal_of"]))
    result["activity"].sort(key=lambda e: -1 if e["at"] is None else e["at"])
