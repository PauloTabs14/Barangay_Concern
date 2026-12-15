"""Extract bounded resident facts. Never trust arbitrary text returned as a topic."""
import re
from knowledge import norm

LANDMARKS = ("basketball court", "covered court", "waiting shed", "palengke", "paaralan",
             "plaza", "parke", "simbahan", "school", "playground", "barangay hall", "health center",
             "day care center", "terminal", "tulay", "chapel", "elementary school", "high school")
NUMBER = r"(?:\d{1,4}|isang|dalawang|tatlong|apat na|limang|anim na|pitong|walong|siyam na|sampung|ilang|one|two|three|four|several)"
PATTERNS = {
    "duration": NUMBER+r" (?:oras|araw|linggo|buwan|taon|days?|weeks?|months?|hours?|years?)|matagal na",
    "onset": r"ngayong umaga|kaninang umaga|this morning|kanina lang",
    "frequency": r"tuwing gabi|gabi gabi|araw araw|tuwing umaga|tuwing umuulan|palagi|madalas|paulit ulit|every night|nightly|daily|at night|every day",
    "affected": r"(?:(?:maraming|mga|many|"+NUMBER+r") )?(?:batang|bata|estudyante|mag aaral|matatanda|senior citizens?|pwd|residente|pamilya|kabahayan|children|kids|students|residents|families|pedestrians)(?: (?:na )?(?:dumadaan|naglalakad|pass by|walk here|passing by))?",
    "risk": r"walang panganib|may panganib|delikado|madilim|dangerous|unsafe|nakaharang sa daan|hindi madaanan|walang madaanan|blocked access|may naaksidente|may aksidente",
    "protection": r"walang harang|may (?:matibay na )?harang|may babala|may bakod|walang babala|no barrier|barricaded|cordoned off|well lit|maliwanag pa rin",
    "condition": r"sira ulit|sira pa din|hindi pa rin gumagana|sira pa rin|hanggang ngayon|hindi pa naaayos|hindi pa napapalitan|hindi pa naayos|naayos na|gumagana na|still broken|still ongoing|repaired|still out"
}
FACTS = {k: re.compile(r"\b(?:"+v+r")\b") for k,v in PATTERNS.items()}
NEG = re.compile(r"\b(?:hindi|di|wala|walang|no|not|hindi na|instead of)(?: sa| ang| pala| mga)? $")
DEPENDENT = re.compile(r"\b(?:yan|yang|yun|yung|doon|dito|ganyan|ito|iyan|iyon|dyan|doon pa rin|pala|irereport|detalye|details|dapat kong gawin|this|there|still|same issue)\b")
NEW = re.compile(r"\b(?:ibang concern|bagong (?:ulat|concern|problema)|isa pang|another issue|new report|another report)\b")


def places(q, choices):
    candidates = []
    for name in choices:
        phrase = norm(name)
        aliases = [phrase]
        if phrase.startswith("yagit "):
            aliases.append("yagit")
        if phrase.startswith("pascor drive queensway"):
            aliases.extend(["pascor drive queensway","queensway"])
        if phrase.startswith("pascor drive kanto"):
            aliases.append("kanto banda")
        for term in aliases:
            for m in re.finditer(r"\b"+re.escape(term)+r"\b",q):
                if not NEG.search(q[:m.start()]):
                    candidates.append((m.start(),m.end(),name))
    explicit=[name for i,j,name in candidates if re.match(r" pala\b",q[j:]) or
              re.search(r"\b(?:actually|correction|ang tama|i meant)(?: sa| in)? $",q[:i])]
    if len(set(explicit))==1:
        return explicit[0],False
    names = {name for i,j,name in candidates if not any(
        a<=i and b>=j and b-a>j-i for a,b,_ in candidates)}
    return next(iter(names)) if len(names)==1 else "", len(names)>1


def extract(q, locations):
    location, ambiguous = places(q, locations)
    landmark, multiple = places(q, LANDMARKS)
    result = {}
    for key, pattern in FACTS.items():
        for match in pattern.finditer(q):
            if not NEG.search(q[:match.start()]):
                result[key] = match.group()
    if re.search(r"\b(?:regularly used by|frequented by) (?:many )?(?:children|kids)\b",q):
        result["affected"]="mga batang dumadaan"
    if re.search(r"\b(?:nasira|sira|bumalik|nabara|broke|broken) (?:na )?(?:ulit|muli|again)\b",q):
        result.pop("duration",None)
        result["condition"]="sira ulit"
    if location:
        result["location"] = location
    elif ambiguous or re.search(r"\bpascor\b",q) and "yagit" not in q:
        result["ambiguous"] = True
    if landmark:
        result["landmark"] = landmark
    if multiple:
        result["uncertainLandmark"] = True
    return result


def merge(q, old, pair, locations):
    facts = extract(q,locations)
    same = (old.get("category"),old.get("code")) == pair
    related = same and not NEW.search(q)
    if related and facts.get("landmark") and old.get("landmark") not in ("",None,facts["landmark"]) and not re.search(r"\b(?:pala|hindi|correction|actually|instead|mali)\b",q):
        related=False
    if related and facts.get("location") and old.get("location") not in ("", None, facts["location"]):
        related = bool(re.search(r"\b(?:pala|hindi|correction|actually|instead|mali)\b",q))
    result = dict(category=pair[0],code=pair[1],location="",landmark="")
    if related:
        for key, allowed in (("location",locations),("landmark",LANDMARKS)):
            if old.get(key) in allowed:
                result[key] = old[key]
        for key,pattern in FACTS.items():
            value = old.get(key)
            if isinstance(value,str) and len(value)<=70 and pattern.fullmatch(value):
                result[key] = value
        for flag,key in (("ambiguous","location"),("uncertainLandmark","landmark")):
            if old.get(flag) is True and not facts.get(key):
                result[flag] = True
        for key in ("location","landmark","affected","risk","protection","duration","frequency","condition"):
            if result.get(key) and re.search(r"\b(?:hindi|di|walang|wala nang|no|not)(?: sa| ang| mga)? "+re.escape(norm(result[key]))+r"\b",q):
                result.pop(key,None)
    if facts.get("duration"):
        result.pop("onset",None)
    if facts.get("condition")=="sira ulit":
        result.pop("duration",None)
    if facts.get("condition") in ("naayos na","gumagana na","repaired"):
        for key in ("risk","frequency","affected","duration"):
            result.pop(key,None)
    result.update(facts)
    for key,flag in (("location","ambiguous"),("landmark","uncertainLandmark")):
        if result.get(flag) or not result.get(key):
            result[key] = ""
    return result


def duration_phrase(value):
    """Translate only the bounded duration field, preserving the reported quantity."""
    amount,_,unit=value.partition(" ")
    units={"day":"araw","week":"linggo","month":"buwan","year":"taon","hour":"oras"}
    if unit.rstrip("s") not in units:
        return value.removesuffix(" na")
    counts={"one":"isang","two":"dalawang","three":"tatlong","four":"apat na","several":"ilang"}
    return counts.get(amount,amount)+" "+units[unit.rstrip("s")]


def exposure_phrase(issue):
    people=issue.get("affected","")
    replacements={"children":"mga bata","kids":"mga bata","students":"mga estudyante",
                  "residents":"mga residente","families":"mga pamilya","pedestrians":"mga naglalakad",
                  "pass by":"na dumadaan","passing by":"na dumadaan","walk here":"na naglalakad dito",
                  "many":"maraming"}
    for key,value in replacements.items():
        people=re.sub(r"\b"+key+r"\b",value,people)
    people=people.replace("mga bata na ","mga batang ").replace("maraming mga ","maraming ")
    frequency=issue.get("frequency","")
    times={"nightly":"gabi-gabi","every night":"gabi-gabi","gabi gabi":"gabi-gabi","at night":"sa gabi",
           "every day":"araw-araw","daily":"araw-araw","araw araw":"araw-araw","paulit ulit":"paulit-ulit"}
    return people,times.get(frequency,frequency)


def describe(issue,label):
    duration = duration_phrase(issue.get("duration",""))
    prefix = duration.capitalize()+" nang " if duration else ""
    suffix = " ".join("sa "+issue[k] for k in ("landmark","location") if issue.get(k))
    title = (prefix+(label.lower() if prefix else label)+" "+suffix).strip()
    if issue.get("condition") in ("naayos na","gumagana na","repaired") and label=="Sirang ilaw":
        title=("Naayos na ang ilaw "+suffix).strip()
        return title[:90], title+"."
    sentences = [title]
    if label=="Sirang ilaw" and prefix and issue.get("condition") not in ("naayos na","gumagana na","repaired"):
        sentences=[(prefix+"hindi gumagana ang ilaw "+suffix).strip()]
    people, freq = exposure_phrase(issue)
    if issue.get("onset") and not duration:
        sentences.append("Oras na binanggit: "+issue["onset"])
    if people:
        sentences.append((people+" "+freq).strip().capitalize())
    elif freq:
        sentences.append("Dalas o oras ng problema — "+freq)
    for k in ("condition","risk","protection"):
        if issue.get(k):
            sentences.append(issue[k].capitalize())
    return title[:90], ". ".join(sentences)+"."


def lighting_priority(facts):
    affected = facts.get("affected","")
    night = facts.get("frequency") in ("tuwing gabi","gabi gabi","every night","nightly","at night")
    exposure = re.search(r"\b(?:dumadaan|naglalakad|pass by|passing by|walk here|pedestrians)\b",affected)
    vulnerable = re.search(r"\b(?:batang?|mag aaral|estudyante|matatanda|senior|pwd|children|kids|students)\b",affected)
    if facts.get("condition") in ("naayos na","gumagana na","repaired"):
        return "mababa","Naiulat na gumagana na ang ilaw. Pakikumpirma kung may natitira pang problema."
    if facts.get("condition")=="sira ulit" and not affected:
        return "katamtaman","Nasira muli ang ilaw kaya kailangang masuri ang sanhi ng paulit-ulit na problema."
    if not (affected or facts.get("frequency") or facts.get("duration")):
        return None
    high = night and exposure and vulnerable and facts.get("protection") not in ("well lit","maliwanag pa rin")
    if high:
        duration=duration_phrase(facts.get("duration",""))
        prefix=duration.capitalize()+" nang " if duration else ""
        people,frequency=exposure_phrase(facts)
        if people.startswith("mga "):
            people="may "+people
        return "mataas", (prefix+"hindi gumagana ang ilaw at "+people+" "+frequency+
                          ", kaya may panganib sa kaligtasan ng mga naglalakad.").capitalize()
    _,story = describe({**facts,"location":"","landmark":""},"Sirang ilaw")
    return ("katamtaman", (story+" Kailangang masuri ang ilaw at ang epekto nito sa mga dumaraan.")[:280])
