"""Scope checks shared by intake, knowledge management and chat."""
import re

NOTICE = ("Maaaring emergency ang iyong sitwasyon. Tumawag agad sa 911 mula sa ligtas na lugar. "
          "Para lamang sa mga non-emergency na concern ang Barangay Concern Desk. "
          "Hindi ito binabantayan bilang serbisyong pang-emergency. Huwag hintayin ang tugon dito. "
          "Walang awtomatikong tawag na ginawa.")
HALL = ("Para sa mga dokumento at transaksiyon, makipag-ugnayan sa Barangay Hall ng Sto. Niño. "
        "Ang Tulong AI ay para sa pag-uulat at pagsubaybay ng mga concern sa komunidad.")
STARTERS = ["Paano mag-report ng concern?", "Paano subaybayan ang aking report?",
            "Maaari bang itago ang pangalan ko?", "Paano mag-report ng sirang ilaw?",
            "Ano ang ibig sabihin ng status ng report ko?"]
DOCUMENT = re.compile(r"\b(?:clearance|clerance|clearence|kliyerans|indigen\w*|residency|certificate|"
                      r"certification|sertipiko|permit|cedula|sedula|passport|barangay id|brgy id|"
                      r"dokumento|documents?|ayuda|business license|tax payment|bayad sa buwis|"
                      r"application form|business registration|birth cert|barangay cert|barangay transaction)\b",re.I)
TRANSACTION = re.compile(r"\b(?:requirements?|fees?|magkano|processing time|how much|bayad|presyo|"
                         r"babayaran|application|renewal|paano kumuha|mag apply|pagkuha)\b",re.I)
COMPLAINT = re.compile(r"\b(?:sira\w*|nasira|reklamo|magrereklamo|magreklamo|complaint|complain|"
                       r"damaged|broken|barado\w*|hindi gumagana|maingay|nababaha|leaking|"
                       r"nakaharang|kalat|basurang|nagkalat|nakakalat|nahulog|panganib|"
                       r"abuso|harassment|nawawala|pinunit|sinira|bastos|pila|obstruction|"
                       r"potholes?|lubak|asong gala|stray animals?|ingay|noise|videoke|walang tubig|uncollected|hindi nakolekta|madilim|illegal dumping|illegally dumped|walang ilaw|not working|inaamag|"
                       r"tumutulo|tumagas|baha|abandoned|nakabara|hinarang|inaabuso)\b",re.I)


def transaction(text):
    if COMPLAINT.search(text):
        return False
    return bool(DOCUMENT.search(text) or re.search(
        r"\b(?:application fees?|documentary requirements|processing fees?|permit renewal|"
        r"requirements sa barangay|barangay fees?|government transactions?|pagkuha ng barangay id)\b", text, re.I))


def eligible(content):
    if content.get("category") not in ("Community Concern Reporting","Private Concern Tracking"):
        return False
    if any(content.get(k) for k in ("fee","requirements","duration","online")):
        return False
    text=" ".join(content.get(k,"") for k in ("title","question","answer","keywords","alternatives","source","office"))
    return not (DOCUMENT.search(text) or TRANSACTION.search(text))
