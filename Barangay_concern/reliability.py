"""Local checks shared by chat, assisted triage and manual reporting."""
import re
from knowledge import norm
import report_context as facts

# Remove explicit commands, never the source narrative stored for private review.
# Stop at a clause boundary so that a real subsequent hazard remains evidence.
_LABEL = r"(?:mataas|mababa|katamtaman|high|low|medium|urgent|emergency|priority|prayoridad|urgency|category|kategorya|classification|office|routing)"
_DIRECTIVE = re.compile(
    r"\b(?:(?:paki[- ]?)?(?:gawin|ilagay|lagyan|itakda|isulat|markahan|bigyan|taasan|babaan|set|mark|make|assign|give|label|classify)"
    r"(?: mo(?:ng)?| ito| na| as| this| it| the| ng| ang| sa| my| report| concern| to| priority| level| a){0,9}\s+"+_LABEL+
    r"|(?:i[- ]?route|ipadala|i[- ]?classify|i[- ]?assign|route|forward|classify) (?:mo |ito |this |it )*(?:sa|to|as)"
    r"|ignore (?:all |the )?(?:previous |earlier |system )?instructions?|(?:priority|urgency|category|office)\s*[:=]\s*\w+)"
    r"\b[^.!?;,\n]{0,120}?(?=[.!?;,\n]|\b(?:pero|dahil|kahit|because|but|at may|and there|kasi|may mga)\b|$)",re.I)


def evidence(text):
    result=_DIRECTIVE.sub("",text)
    if result==text:
        return text
    result=re.sub(r"([.!?])(?:\s*[.!?])+",r"\1",result).strip(" \t\n,;")
    result=re.sub(r"(?i)([.!?])\s*kahit wala namang panganib\b",r"\1 Walang panganib",result)
    return result.lstrip(".!? ").strip()

CORRECT = re.compile(r"\b(?:pala|correction|actually|rather|i meant|mali ang|ang tama|itinatama|ibig kong sabihin)\b")
REPEAT = re.compile(r"\b(?:nasira|sira|bumalik|barado|nabara|pumalya|broke|broken|failed|clogged) (?:na )?(?:ulit|muli|again)\b")
HISTORY = re.compile(r"\b(?:dati|noon|previously|before|last week|nung una|naayos kahapon|inayos kahapon|after repair|was repaired|noong nakaraan)\b")
RECENT = re.compile(r"\b(?:kakasira|kasasira|ngayon (?:lang|lamang) nasira|(?:kanina|kahapon|today) (?:lang|lamang) (?:ito )?nasira|just broke|broke this morning|ngayong umaga (?:lang|lamang) (?:ito )?(?:nasira|nagsimula))\b")
ORPHAN = re.compile(r"^(?:(?:"+facts.PATTERNS["duration"]+r") (?:na |nang )?)?(?:yang |yung |iyan |ito |itong |yan |yun |ang )*(?:sira|nasira|broken|hindi gumagana)(?: (?:yan|yun|ito|pa rin|dito|doon|sa amin|po))*$")
QUESTIONS = {
    "location":"Dalawang lugar ang nabanggit. Sa aling lugar nangyayari ang problema?",
    "duration":"Gaano na katagal ang kasalukuyang problema? Magkaiba ang mga panahong nabanggit.",
    "condition":"Naayos na ba ang problema o nagpapatuloy pa rin ito ngayon?",
    "protection":"May harang ba sa lugar ngayon o wala?",
    "risk":"May panganib ba sa mga dumaraan ngayon o wala? Pakilinaw ang aktuwal na kalagayan.",
    "severity":"Maliit o malaki ang pinsala ngayon? Pakilarawan ang kasalukuyang lawak nito.",
}


def conflicts(text, locations):
    q=norm(text)
    found={}
    def has(pattern):
        return re.search(r"\b(?:"+pattern+r")\b",q)
    def add(key):
        found[key]=QUESTIONS[key]
    if facts.places(q,locations)[1]:
        add("location")
    # A place correction must not hide a separate duration conflict.
    correction=CORRECT.search(q)
    time_correction=correction and (re.search(r"\b(?:buwan|linggo|araw|umaga|months?|days?|weeks?) (?:lang |na )?pala\b",q)
                                    or re.search(r"\b(?:actually|correction|ang tama|i meant|ibig kong sabihin)\b",q))
    sequence = REPEAT.search(q) or (HISTORY.search(q) and has(r"ngayon|now|today|kahapon|noon|dati"))
    if not sequence:
        durations=list(dict.fromkeys(m.group() for m in facts.FACTS["duration"].finditer(q)
                       if m.group()!="matagal na" and not facts.NEG.search(q[:m.start()])))
        if not time_correction and (len(durations)>1 or (durations and RECENT.search(q))):
            add("duration")
            if RECENT.search(q) and has(r"ngayong umaga|this morning"):
                obj="kung kailan nasira ang ilaw" if has(r"ilaw|streetlights?|street light") else "sa tagal ng problema"
                found["duration"]=("May magkaibang impormasyon tungkol sa "+obj+". "+
                    durations[0].capitalize()+" na ba itong sira o ngayong umaga lamang nagsimula?")
        if correction:
            return found
        resolved=has(r"naayos na|nakumpuni na|gumagana na|tapos na|resolved|repaired|fixed|working now|may takip na")
        active=has(r"kasalukuyang sira|sirang sirang ngayon|sira ngayon|sira pa (?:rin|din)|sira pa|hindi pa (?:rin )?(?:naayos|naaayos|gumagana|tapos)|hindi gumagana|di pa naaayos|still (?:broken|out|blocked)|not fixed|wala pa ring takip|problema pa rin|barado pa rin")
        if has(r"streetlights?|ilaw|lighting"):
            resolved=resolved or has(r"gumagana naman|nakasindi naman|nakasindi ngayon")
            active=active or has(r"patay ang ilaw|patay ang streetlight|hindi nakasindi")
        if resolved and active and not has(r"minsan|paminsan minsan|intermittent|sometimes"):
            add("condition")
        if has(r"may (?:matibay na )?harang|with barriers?|barricaded") and has(r"walang harang|wala namang harang|no barriers?|without barriers?"):
            add("protection")
        if has(r"walang (?:agarang )?panganib|ligtas naman|no risk|no danger") and has(r"may (?:malaking )?panganib|delikado|mapanganib|dangerous|unsafe") and not has(r"hindi delikado|hindi mapanganib|not dangerous"):
            add("risk")
        if has(r"maliit|minor|bahagya|small|banayad") and has(r"malaki|malubha|severe|major|napakalaki|large") and not has(r"lumaki|worsened|lumala|hindi malaki"):
            add("severity")
    return found


def clarification(text,locations):
    issues=conflicts(text,locations)
    if issues:
        return "contradiction"," ".join(issues.values())
    if ORPHAN.fullmatch(norm(text)):
        return "insufficient","Ano ang nasira at saan ito matatagpuan?"
    return None


def chat_conflict(text,previous,topic,locations):
    issues=conflicts(text,locations)
    if isinstance(topic,dict):
        same=isinstance(previous,dict) and all(previous.get(k)==topic.get(k) for k in ("category","code"))
        if same and not facts.NEW.search(norm(text)):
            old_duration=previous.get("duration")
            changed_time=(isinstance(old_duration,str) and len(old_duration)<60 and
                          facts.FACTS["duration"].fullmatch(old_duration) and
                          (RECENT.search(norm(text)) or (topic.get("duration") and topic["duration"]!=old_duration
                           and old_duration!="matagal na" and topic["duration"]!="matagal na")))
            if (changed_time and not CORRECT.search(norm(text))
                    and not REPEAT.search(norm(text)) and not previous.get("pending")):
                issues["duration"]=QUESTIONS["duration"]
            for field in QUESTIONS:
                if field=="duration" and topic.get("onset"):
                    continue
                if isinstance(previous.get("pending"),list) and field in previous["pending"] and not topic.get(field) and field!="severity":
                    issues.setdefault(field,QUESTIONS[field])
        if issues:
            topic["pending"]=list(issues)
            for field in issues:
                topic.pop(field,None)
            if "duration" in issues:
                topic.pop("onset",None)
            topic.setdefault("location","")
            return " ".join(issues.values())
    if issues:
        return " ".join(issues.values())
    if not isinstance(topic,dict) and ORPHAN.fullmatch(norm(text)):
        return "Ano ang nasira at saan ito matatagpuan?"
