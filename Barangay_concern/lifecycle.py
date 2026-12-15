"""Provisional workflow. All writes run under the caller's SQLite writer lock."""
import re

SCHEMA = """
CREATE TABLE IF NOT EXISTS concern_status_history (
 id INTEGER PRIMARY KEY, concern_id INTEGER NOT NULL REFERENCES concerns(id),
 previous_status TEXT, new_status TEXT, event_type TEXT NOT NULL,
 changed_by INTEGER REFERENCES officials(id), changed_at INTEGER,
 resolution_cycle INTEGER NOT NULL DEFAULT 1, emergency INTEGER,
 reason TEXT, resolution TEXT, internal_remarks TEXT, public_update TEXT
);
CREATE INDEX IF NOT EXISTS status_by_report ON concern_status_history(concern_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS one_origin ON concern_status_history(concern_id)
 WHERE event_type IN ('baseline','submitted');
CREATE TABLE IF NOT EXISTS publication_history (
 id INTEGER PRIMARY KEY, concern_id INTEGER NOT NULL REFERENCES concerns(id),
 changed_by INTEGER NOT NULL REFERENCES officials(id), changed_at INTEGER NOT NULL,
 previous_privacy TEXT NOT NULL, privacy TEXT NOT NULL, status TEXT NOT NULL,
 milestone INTEGER NOT NULL, approved_update TEXT, changed_fields TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS publication_by_report ON publication_history(concern_id,id);
"""
BASELINE = """INSERT INTO concern_status_history(concern_id,new_status,event_type)
 SELECT c.id,c.status,'baseline' FROM concerns c WHERE NOT EXISTS
 (SELECT 1 FROM concern_status_history h WHERE h.concern_id=c.id)"""
STEPS = ("natanggap", "sinisiyasat", "naaksyunan", "tapos")


def meaningful(value):
    words = re.findall(r"[^\W\d_]+", value.casefold())
    letters = "".join(words)
    return (len(letters) >= 10 and len(set(letters)) >= 5 and len(set(words)) >= 2
            and not re.fullmatch(r"(test|testing|placeholder|sample|dummy|asdf|qwerty|none|na|done|ok|lorem|ipsum|wala|abc)+", letters))


def transition(db, row, data, actor, now, emergency):
    old, new = row["status"], data.get("status")
    action = data.get("action", "advance")
    if new not in STEPS or old not in STEPS:
        raise ValueError("invalid_transition")
    if action == "correction" and new == old:
        kind = "correction"
    elif old == "tapos":
        if new != "sinisiyasat" or action != "reopen" or data.get("confirmed") is not True:
            raise ValueError("invalid_transition")
        kind = "reopen"
    elif old == "naaksyunan" and new == "sinisiyasat":
        kind = "return"
    elif STEPS.index(new) > STEPS.index(old):
        kind = "advance" if STEPS.index(new) == STEPS.index(old)+1 else "skip"
    else:
        raise ValueError("invalid_transition")
    if kind != action:
        raise ValueError("invalid_transition")
    if kind != "advance" and not meaningful(data.get("reason", "")):
        raise ValueError("reason_required")
    if new == "tapos" and kind != "correction":
        if data.get("confirmed") is not True or not meaningful(data.get("resolution", "")):
            raise ValueError("resolution_required")
    elif data.get("resolution"):
        raise ValueError("invalid_transition")
    cid = row["id"]
    db.execute(BASELINE+" AND c.id=?", (cid,))
    cycle = db.execute("SELECT resolution_cycle FROM concern_status_history WHERE concern_id=? "
                       "ORDER BY id DESC LIMIT 1", (cid,)).fetchone()[0] + (kind == "reopen")
    db.execute("""INSERT INTO concern_status_history
        (concern_id,previous_status,new_status,event_type,changed_by,changed_at,resolution_cycle,
         emergency,reason,resolution,internal_remarks,public_update) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
        (cid, old, new, kind, actor, now, cycle, emergency, data.get("reason"),
         data.get("resolution"), data.get("internalRemarks"), data.get("publicUpdate")))
    db.execute("UPDATE concerns SET status=?,reassessment_pending=?,revision=revision+1 WHERE id=?",
               (new, kind == "reopen" or row["reassessment_pending"], cid))


def publish(db, row, changes, actor, now):
    old = row["privacy_status"]
    new = changes.get("privacy_status", old)
    update = changes.get("public_updates", row["public_updates"])
    explicit = changes.pop("approve_milestone", False)
    changed = [k for k,v in changes.items() if v != row[k]]
    milestone = new == "approved" and changes.get("privacy_status") == "approved" and (
        old != new or "public_updates" in changed or explicit)
    if milestone and old == new and "public_updates" not in changed:
        # A status-only approval must not republish a previous message.
        update = ""
        last = db.execute("SELECT status FROM publication_history WHERE concern_id=? "
                          "AND milestone=1 ORDER BY id DESC LIMIT 1", (row["id"],)).fetchone()
        if last and last[0] == row["status"]:
            milestone = False
    if not changed and not milestone:
        raise ValueError("no_change")
    if new == "approved" and (old != new or any(k.startswith("public_") for k in changed)):
        if changes.get("privacy_status") != "approved" or ("public_updates" not in changes and row["public_updates"]):
            raise ValueError("approval_required")
    db.execute("""INSERT INTO publication_history
        (concern_id,changed_by,changed_at,previous_privacy,privacy,status,milestone,approved_update,changed_fields)
        VALUES (?,?,?,?,?,?,?,?,?)""", (row["id"], actor, now, old, new, row["status"],
        bool(milestone), update if milestone else None, ",".join(changed)))
    assignments = ", ".join(k+"=?" for k in changes)
    db.execute(f"UPDATE concerns SET {assignments}, revision=revision+1 WHERE id=?", (*changes.values(),row["id"]))


def progress(db, cid):
    return db.execute("""SELECT status,changed_at,approved_update FROM publication_history
        WHERE concern_id=? AND milestone=1 AND privacy='approved' AND id >
        (SELECT coalesce(max(id),0) FROM publication_history WHERE concern_id=? AND privacy!='approved')
        ORDER BY id""", (cid,cid))


def history(db, row, reviews, now):
    events = []
    def elapsed(end, begin):
        if begin is not None and end >= begin:
            return end - begin
        return None

    start = created = row["created_at"]
    metrics = dict(investigation=None, action=None, resolutions=[], waiting=None, cycleWaiting=None)
    for h in db.execute("""SELECT h.*,o.username FROM concern_status_history h
            LEFT JOIN officials o ON o.id=h.changed_by WHERE concern_id=? ORDER BY h.id""", (row["id"],)):
        at, kind, status = h["changed_at"], h["event_type"], h["new_status"]
        events.append(dict(group="status", kind=kind, at=at, actor=h["username"], status=status,
                           previous=h["previous_status"], reason=h["reason"], resolution=h["resolution"],
                           notes=h["internal_remarks"], draft=h["public_update"], cycle=h["resolution_cycle"],
                           emergency=h["emergency"]))
        if at is None or kind in ("submitted","correction"):
            continue
        if kind == "reopen":
            start = at
        if status == "sinisiyasat" and metrics["investigation"] is None:
            metrics["investigation"] = elapsed(at, created)
        if status in ("naaksyunan","tapos") and metrics["action"] is None:
            metrics["action"] = elapsed(at, created)
        if status == "tapos":
            metrics["resolutions"].append(dict(cycle=h["resolution_cycle"], at=at,
                                               lifetime=elapsed(at, created), duration=elapsed(at, start)))
    metrics["active"] = bool(row["active"])
    if row["active"]:
        metrics.update(waiting=elapsed(now, created), cycleWaiting=elapsed(now, start))
    for p in db.execute("""SELECT p.*,o.username FROM publication_history p
            JOIN officials o ON o.id=p.changed_by WHERE concern_id=? ORDER BY p.id""", (row["id"],)):
        events.append(dict(group="publication", at=p["changed_at"], actor=p["username"],
                           previous=p["previous_privacy"], privacy=p["privacy"], fields=p["changed_fields"],
                           status=p["status"] if p["milestone"] else None, update=p["approved_update"]))
    events.extend(dict(r, group="assessment", actor=r["reviewer"]) for r in reversed(reviews))
    events.sort(key=lambda e: -1 if e["at"] is None else e["at"])
    return dict(activity=events, metrics=metrics, reassessmentPending=bool(row["reassessment_pending"]))
