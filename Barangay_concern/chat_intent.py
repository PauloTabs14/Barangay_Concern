"""Resolve user turns without storing transcripts or consulting resident records."""
import re

import knowledge as kb
import report_context as facts

# Reuse triage codes. These additional cues cover informal questions, not urgency.
CUES = (
    ("ilaw","streetlight_out",r"ilaw|ilaw ng poste|ilaw s kanto|streetlyt|streetlights?|street lights?|streetlamps?|public lighting|lamp post|lampost|poste ng ilaw|court lights?|lights? (?:at|in|on) (?:the )?(?:basketball court|street)"),
    ("basura","waste_collection",r"basura|bsura|garbage|trash|waste collection"),
    ("iba","drainage",r"kanal|drainage|drains?|imburnal"),
    ("iba","flooding",r"binabaha|bumabaha|flooded|pag baha"),
    ("kalsada","pothole",r"butas (?:sa|ang) (?:daan|kalsada)|lubak lubak|sirang daan|road potholes?|sira(?:ng)? (?:ang |yung )?(?:daan|kalsada)|pot holes?|potholes|damaged road"),
    ("tubig","water_service",r"wla(?:ng)? (?:na )?tubig|wala na namang tubig|water cut|wala (?:na )?(?:ang |ng )?tubig|water interruption|no water|water outage|water supply"),
    ("tubig","electricity_service",r"kuryente|kuryenti|kurynt[e]?|brown out|blackout|no power|electricity"),
    ("hayop","other",r"aso|asong|pusa|pusang|hayop|animals?|dogs?|cats?"),
    ("kapayapaan","noise",r"maingay|maiingay|noisy|loud music"),
    ("kapayapaan","other",r"peace and order|kapayapaan|kaguluhan"),
    ("kalusugan","public_health",r"public health|kalusugan|health hazard|mosquitoes|malaria|outbreak"),
)
GREETING=re.compile(r"(?:hi+|hello+|hey|helo|kumusta|kamusta|magandang (?:umaga|gabi|hapon|araw)|good (?:morning|afternoon|evening))(?: po| tulong ai| there| ai)*")
REPORT=r"(?:i ?re(?:re)?port|mag ?report|ireklamo|iulat|maiulat|isumbong|report|reporting|ulat|reklamo|concern)"
FOLLOW_WORDS=set("""po ba ang itong ito neto nito yun yon iyon iyan yan nun nyan naman kaya pa rin din ko ako
ng sa para lang mga yung siya sya ganun pano paano papaano ano anong magkano mag kano bayad babayaran
kailangan requirements requirement reqs dokumento papeles dadalhin gaano gano katagal tagal ilang araw
saan san kukuha ilalagay pupunta dapat tanggapan pwede puwede bang online walang valid id kung pag kapag may
libre kailan oras lokasyon detalye ilagay dito doon ito paano mairereport what are the is it this that a for
do i need how much long does take to apply where can get cost fee fees free documents required without
processing time else more please tell me explain about and if my location details payment pay""".split())


def followup(q):
    # Every substantive token must belong to a dependent request. Unknown nouns
    # break inheritance, even if the question starts with "paano" or "magkano".
    rest=re.sub(r"\b"+REPORT+r"\b"," ",q)
    return bool(q and set(rest.split())<=FOLLOW_WORDS and re.search(
        r"\b(?:ano pa|what else|tell me more|magkano|mag kano|bayad|babayaran|requirements?|reqs|dokument[o]|papeles|kailangan|dadalhin|katagal|tagal|ilang araw|saan|san|online|valid id|libre|yun|iyon|yan|ito|fee[s]?|cost|how much|how long|where|documents?|processing time|details|detalye|lokasyon|location|"+REPORT+r")\b",q))


def resolve(q, previous, matches, labels, locations):
    """Return a service index, a closed-vocabulary incident, or a control intent."""
    service=kb.topic(q)
    if service==5 or re.search(r"\b(?:track(?:ing)? code|subaybay|i ?track|status ng (?:aking )?(?:report|concern|ulat))\b",q):
        return 5
    if GREETING.fullmatch(q):
        return "greeting"
    if re.search(r"\b(?:business|biz|negosyo)\b",q) and re.search(r"\b(?:clearance|permit|clr)\b",q):
        return 3
    if service in (0,1,2,3,6,7):
        return service
    if re.search(r"\b(?:certificate|sertipiko|cert|dokumento ng barangay|barangay document)\b",q):
        return "document"
    old=previous if isinstance(previous,dict) else {}
    cat,code=old.get("category"),old.get("code")
    prior_issue=isinstance(cat,str) and isinstance(code,str) and code in labels.get(cat,{})
    candidates=[pair for pair in matches if pair[1] not in ("fire","repaired_cover")]
    if not candidates:
        candidates=[(c,k) for c,k,p in CUES if re.search(r"\b(?:"+p+r")\b",q)]
    if candidates:
        category,subtype=candidates[0]
        if subtype not in labels.get(category,{}):
            subtype="other"
        return facts.merge(q,old,(category,subtype),locations)
    if (prior_issue and not facts.NEW.search(q) and
            (facts.extract(q,locations) or facts.DEPENDENT.search(q) or
             re.search(r"\b(?:lokasyon|location|it|ano pa)\b",q) and followup(q))):
        return facts.merge(q,old,(cat,code),locations)
    if followup(q):
        if service is None and type(previous)==int and previous in range(len(kb.CATEGORIES)):
            return previous
    if service is None and re.search(r"\b"+REPORT+r"\b",q):
        return 4
    return service


def guidance(issue,labels,en):
    category,code=issue["category"],issue["code"]
    label=labels[category][code]
    if code=="streetlight_out":
        label="Sirang ilaw"
    location,landmark=issue["location"],issue["landmark"]
    subject=" ".join([label]+["sa "+x for x in (landmark,location) if x])
    if en:
        steps=["Select Mag-report ng Concern.", "Choose "+(location or "the location")+".",
               "Enter "+(landmark or "a nearby landmark")+" and describe what happened.",
               "Review the form and submit it yourself."]
        intro="You can report this issue for review."
    else:
        steps=["Pindutin ang Mag-report ng Concern.",
               "Piliin ang "+(location+" bilang lokasyon." if location else "lokasyon."),
               "Ilagay ang "+(landmark+" bilang palatandaan." if landmark else "malapit na palatandaan."),
               "Ilarawan ang problema, suriin at ipadala ang ulat."]
        intro="Maaari mong i-report ang "+subject[0].lower()+subject[1:]+" para masuri ng barangay."
    lines=[intro]+[f"{i}. {step}" for i,step in enumerate(steps,1)]
    if category=="ilaw" or code in ("electrical_damage","electricity_service"):
        lines.append("Do not attempt electrical repairs yourself." if en else "Huwag kumpunihin nang mag-isa ang kagamitang elektrikal.")
    if issue.get("ambiguous") or issue.get("uncertainLandmark"):
        return kb.reply("Aling lugar at palatandaan ang tinutukoy mo? Pumili ng isang lugar sa listahan ng form.",topic=issue)
    title,story=facts.describe(issue,label)
    if any(key in issue for key in facts.FACTS):
        lines.insert(1,"Detalye ng ulat: "+story)
        risk=facts.lighting_priority(issue) if code=="streetlight_out" else None
        if risk:
            lines.append("Paunang antas: "+risk[0].capitalize()+". "+risk[1])
    result=kb.reply("\n".join(lines),topic=issue,report=dict(title=title,story=story,**issue))
    result["suggestions"]=["Maaari bang itago ang pangalan ko?", "Ano ang dapat ilagay sa detalye?",
                           "Paano subaybayan ang report ko?"]
    return result
