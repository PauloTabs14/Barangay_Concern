"""Read-only scheduling policy for the authenticated dashboard."""

GROUPS = ("mataas", "katamtaman", "mababa", "unknown")
LANE = """CASE WHEN urgency = 'mataas' THEN 0
               WHEN urgency = 'katamtaman' THEN 1
               WHEN urgency = 'mababa' THEN 2 ELSE 3 END"""
ACTIVE = "status IN ('natanggap','sinisiyasat','naaksyunan')"
UNASSESSED = "(urgency IS NULL OR urgency NOT IN ('mataas','katamtaman','mababa'))"
REVIEW = f"(COALESCE(review_required, 1) = 1 OR {UNASSESSED})"
UNKNOWN_FLAG = "(emergency = 0 AND COALESCE(emergency_source,'legacy') = 'legacy')"
# A single latest review supplies the effective fields for filtering, counts and order.
# The original report and all earlier decisions remain immutable assessment evidence.
BASE = f"""WITH effective AS (
    SELECT COALESCE((SELECT state FROM moderation_events m WHERE m.concern_id=c.id
                       ORDER BY m.id DESC LIMIT 1),'clear') AS moderation,
           c.id, c.ticket, c.title, c.detail, c.location, c.place, c.name, c.phone,
           c.original_story, c.resident_urgency, c.system_urgency, c.urgency_reason,
           c.hide_name, c.ai_recommendation, c.assessment_source, c.privacy_status,
           c.public_title, c.public_summary, c.public_updates, c.internal_remarks,
           c.status, c.created_at, c.category AS initial_category, c.subcategory AS initial_subcategory,
           c.urgency AS initial_urgency, c.emergency AS initial_emergency,
           c.emergency_source AS initial_source, c.review_required AS initial_review,
           c.revision AS version, c.reassessment_pending, COALESCE(r.category,c.category) AS category,
           CASE WHEN r.id IS NULL THEN c.subcategory ELSE r.subcategory END AS subcategory,
           COALESCE(r.urgency, CASE WHEN c.system_urgency IN ('mababa','katamtaman','mataas') THEN c.system_urgency
                    ELSE c.urgency END) AS urgency,
           COALESCE(r.emergency,c.emergency) AS emergency,
           CASE WHEN r.emergency IS NULL THEN c.emergency_source ELSE 'official' END AS emergency_source,
           CASE WHEN c.reassessment_pending THEN 1 WHEN r.id IS NULL THEN c.review_required WHEN r.emergency IS NULL THEN 1 ELSE 0 END AS review_required
    FROM concerns c LEFT JOIN assessment_reviews r ON r.id=(
        SELECT id FROM assessment_reviews WHERE concern_id=c.id ORDER BY id DESC LIMIT 1)
), reports AS (
    SELECT *, {LANE} AS lane, {REVIEW} AS needs_review, {ACTIVE} AS active FROM effective
) """
SORT = {
    "priority": "active DESC, lane, created_at, id",
    "waiting": "active DESC, created_at, id",
    "oldest": "created_at, id",
    "newest": "created_at DESC, id DESC",
}
VIEWS = {"active": "active", "completed": "status='tapos'", "all": "1", "review": "needs_review"}


def overview(db):
    groups = dict.fromkeys(GROUPS, 0)
    workflow = {}
    review = legacy = 0
    for row in db.execute(BASE + """
            SELECT status, active, lane, emergency, count(*) AS n, sum(needs_review) AS checks
            FROM reports GROUP BY status, active, lane, emergency"""):
        status = row["status"]
        workflow[status] = workflow.get(status, 0) + row["n"]
        if row["active"]:
            if row["emergency"]:
                legacy += row["n"]
            else:
                groups[GROUPS[row["lane"]]] += row["n"]
            review += row["checks"]
    return dict(groups=groups, active=sum(groups.values())+legacy, legacy=legacy, review=review,
                workflow=workflow, total=sum(workflow.values()))


def read_queue(db, options, choices):
    if not isinstance(options, dict) or any(not isinstance(v, str) for k, v in options.items()
                                            if k not in ("page", "size")):
        raise ValueError
    page, size = options.get("page", 1), options.get("size", 25)
    if type(page) is not int or page < 1 or type(size) is not int or size not in (10, 25, 50):
        raise ValueError
    allowed = set(choices) | {"page", "size", "view", "sort", "group", "review", "search"}
    if options.keys() - allowed:
        raise ValueError
    order = SORT[options.get("sort", "priority")]
    where = [VIEWS[options.get("view", "active")]]
    params = []
    for column, values in choices.items():
        value = options.get(column)
        if not value:
            continue
        if column == "urgency" and value == "unknown":
            where.append(UNASSESSED)
        elif value in values:
            where.append(column + " = ?")
            params.append(value)
        else:
            raise ValueError
    if options.get("group"):
        where.append("lane = ? AND emergency=0")
        params.append(GROUPS.index(options["group"]))
    if options.get("review"):
        where.append("needs_review = ?")
        params.append({"yes": 1, "no": 0}[options["review"]])
    search = options.get("search", "").strip().casefold()
    if search:
        if len(search) > 200:
            raise ValueError
        db.create_function("fold", 1, lambda text: (text or "").casefold())
        columns = ("ticket", "title", "detail", "original_story", "name", "phone", "place")
        where.append("(" + " OR ".join(f"instr(fold({c}), ?) > 0" for c in columns) + ")")
        params.extend([search] * len(columns))

    clause = " FROM reports WHERE " + " AND ".join(where)
    # The totals and the page must describe the same SQLite snapshot.
    db.execute("BEGIN")
    try:
        stats = overview(db)
        total = db.execute(BASE + "SELECT count(*)" + clause, params).fetchone()[0]
        pages = (total + size - 1) // size
        page = min(page, max(1, pages))
        rows = db.execute(BASE + """
            SELECT ticket, title, category, location, urgency, status, created_at AS createdAt,
                   lane, needs_review, emergency, emergency_source, moderation
            """ + clause + " ORDER BY " + order + " LIMIT ? OFFSET ?",
            [*params, size, (page - 1) * size]).fetchall()
    finally:
        db.rollback()
    items = []
    for row in rows:
        item = dict(row)
        lane = item.pop("lane")
        item["group"] = "legacy" if item["emergency"] else GROUPS[lane]
        item["reviewRequired"] = bool(item.pop("needs_review"))
        item["emergency"] = bool(item["emergency"])
        item["emergencyKnown"] = item.pop("emergency_source") != "legacy" or item["emergency"]
        items.append(item)
    return dict(items=items, page=page, pages=pages, size=size, total=total, overview=stats)
