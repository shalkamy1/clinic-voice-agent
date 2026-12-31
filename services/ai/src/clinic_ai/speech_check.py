"""Checks a sentence the model wrote before the caller hears it.

It catches a claim that something was saved when it was not (R-6), a time, date, price or phone number
that no trusted text contains (R-4), and the name of a medicine (R-2). It matches patterns, so it
lowers the risk and does not remove it. What protects the database is the read-back and the API.
"""

import re

from .textnorm import normalize

Time = tuple[int, int]

_THING = r"(?<!\w)(?:و|ف|ب|ل)?(?:ال)?(?:حجز|ميعاد|موعد|كشف|الغاء|نقل)(?:ك|كم|ه|ها|هم|ين)?(?!\w)"
_WAS_DONE = r"(?:ات|ان)(?:حجز|اكد|لغي|لغا|نقل|سجل|اجل|ثبت|غير)(?:ت|وا)?"
# "So that I can make sure" is spelled like "was confirmed".
_NOT_A_CLAIM = r"(?<!عشان )(?<!علشان )(?<!لازم )(?<!ممكن )(?<!محتاج )(?<!عايز )(?<!لو )"
_I_DID = r"(?:حجزت|حجزنا|لغيت|لغينا|الغيت|الغينا|نقلت|نقلنا|اكدت|اكدنا|سجلت|سجلنا|ثبتت|ثبتنا|اجلت|اجلنا)"
# "Did you book before?" is spelled like "I booked".
_NOT_YOU = r"(?<!حضرتك )(?<!انت )(?<!انتي )(?<!لو )"
_DONE_EN = r"(?:booked|confirmed|cancell?ed|moved|rescheduled|saved|reserved)(?!\w)"
_SAVED = re.compile(
    r"(?<!\w)(?:و|ف)?(?:تم|اتم)\s+(?:تاكيد\s+|تسجيل\s+)?(?:ال)?(?:حجز\w*|الغاء|نقل|تغيير|تاجيل|ميعاد\w*|موعد\w*)"
    r"|(?<!\w)(?:و|ف)?(?:انا\s+)?(?:حجزت|حجزنا|لغيت|لغينا|الغيت|نقلت|نقلنا|اكدت|اكدنا|سجلت|سجلنا)\s*(?:لك|لحضرتك|ل\s*حضرتك|ال(?:حجز|ميعاد|موعد))"
    r"|(?:حجزك|ميعادك|موعدك|حجز\s+حضرتك|ميعاد\s+حضرتك|موعد\s+حضرتك|الحجز)\s+(?:خلاص\s+)?(?:اتحجز|اتاكد|تم|اتسجل|اتلغي|اتنقل|موكد|متاكد|متسجل)(?!\w)"
    r"|(?:حجزنالك|حجزتلك|حجزتلحضرتك|محجوزلك|محجوز\s+(?:لك|لحضرتك|باسم\w*))"
    r"|your\s+(?:\w+\s+)?(?:appointment|booking|visit)\s+(?:is|has\s+been|was)\s+(?:now\s+)?(?:booked|confirmed|cancell?ed|moved|rescheduled|saved)"
    r"|(?:you\s+are|you're|you've\s+been)\s+(?:now\s+|all\s+)?(?:booked|confirmed)"
    r"|(?<!\w)i(?:'ve|\s+have)?\s+(?:just\s+)?(?:booked|confirmed|cancell?ed|moved|rescheduled)(?!\w)"
    # The same claims in other word orders.
    rf"|{_THING}\s+(?:(?!(?:مش|مو|لسه|غير)\s)\w+\s+){{0,3}}?(?:{_NOT_A_CLAIM}{_WAS_DONE}|تم|تمت|موكده?|متاكده?|متسجله?|متثبته?)(?!\w)"
    rf"|{_NOT_A_CLAIM}(?<!\w)(?:و|ف)?{_WAS_DONE}\s+(?:خلاص\s+|كده\s+)?{_THING}"
    rf"|(?<!\w)(?:و|ف)?{_WAS_DONE}\s*(?:ل|لك|ليك|لكم|لحضرتك|لحضراتكم|باسم\w*)(?!\w)"
    r"|(?<!\w)(?:و|ف)?(?:اتحجز|انحجز)(?!\w*ش(?!\w))\w*"
    r"|(?<!\w)(?:و|ف)?تمت?\s+(?:\w+\s+){0,2}?(?:ال)?(?:حجز\w*|الغاء|الالغاء|نقل|تغيير|تاجيل|تاكيد|تثبيت|تسجيل)(?!\w)"
    rf"|{_NOT_YOU}(?<!\w)(?:و|ف)?{_I_DID}\s+(?:\w+\s+)?(?:ل(?!و(?!\w))\w+|(?:ال)?(?:حجز|ميعاد|موعد|كشف)\w*)"
    rf"|{_NOT_YOU}(?<!\w)(?:و|ف)?{_I_DID}(?:ه|ها|لك|ليك|له|لها|لكم|لهم|هولك|هالك|هوله|هولها|هالها|هاله)(?!\w)"
    r"|(?:ميعادك|موعدك)\s+(?:\w+\s+)?محجوز|محجوز\s*ل(?!سه(?!\w)|حد|مريض|شخص|غير|واحد)\w+"
    rf"|(?:appointment|booking|visit|reservation|cancellation)\s+(?:(?:is|was|has\s+been|have\s+been)\s+)(?:(?!not\s)\w+\s+)?{_DONE_EN}"
    rf"|(?<!\w)(?:it|everything|you|he|she|son|daughter|mother|father)(?:'s|'re|\s+is|\s+are|\s+has\s+been|\s+have\s+been)\s+(?:(?:now|all|both|also)\s+)?(?:{_DONE_EN}|all\s+set)"
    rf"|(?<!\w)(?:i|we)(?:'ve|\s+have)?\s+(?:(?:just|also|now|already|gone\s+ahead\s+and|went\s+ahead\s+and)\s+)*{_DONE_EN}"
)
# "Booking confirmed" is a claim at the start of a phrase, and "would you like your booking moved?" is not.
_SAVED_SHORT = re.compile(
    r"^(?:(?:ok|okay|great|good|done|perfect|and|so|all|your|the)\s+)*"
    rf"(?:(?:appointment|booking|visit|reservation|cancellation)\s+{_DONE_EN}|(?:booked|confirmed|cancell?ed)$)"
)
# Claims made with ordinary verbs ("I made you a booking") or with a state ("your booking is ready").
_WORK = r"(?<!\w)(?:و|ف|ب|ل)?(?:ال)?(?:حجز|ميعاد|موعد|الغاء|نقل|تغيير|تاجيل|تعديل)(?:ك|كم|ه|ها|هم|ين)?(?!\w)"
_OWN = r"(?<!\w)(?:و|ف)?(?:(?:حجز|ميعاد|موعد|حجوزات|مواعيد)(?:ك|كم)|(?:حجز|ميعاد|موعد)\s+(?:حضرتك|حضراتكم|ابنك|بنتك|والدك|والدتك|مامتك|مراتك|جوزك))"
_FOR = r"ل(?:ك|كم|يك|يكم|ه|ها|هم|حضرتك|حضراتكم|ابنك|بنتك|والدك|والدتك|مامتك|مراتك|جوزك)"
_MADE = r"(?:(?:عمل|ظبط|رتب|قيد|ضيف|خلص|غير|ضف|اضف|حط|نزل)(?:ت|نا|يت|ينا))"
_GAP = r"(?:(?!(?:بحث|عن|مش|لسه|راي\w*)\s)\w+\s+){0,4}?"
_MADE_IT = re.compile(
    rf"{_NOT_YOU}(?<!\w)(?:و|ف)?(?:"
    rf"(?P<to_you>(?:{_MADE}|عامله?)\s*{_FOR}(?!\w)\s+{_GAP}(?:{_WORK}|(?:ال)?كشف(?!\w)))"
    rf"|{_MADE}\s+{_GAP}{_WORK}"
    r"|(?:عمل|ظبط|رتب)(?:ت|نا)(?:ه|ها|هم|هو|ها)ل(?:ك|كم|ه|ها|هم)(?!\w)"
    r"|(?:عمل|ظبط|رتب)(?:ت|نا)(?:ه|ها|هم)\s+لحضرتك"
    r"|(?:ات|ان)(?:عمل|ضاف|ظبط|رتب|قيد)ت?(?:ك|لك|له|لها|لكم)?(?!\w)\s+" + _GAP + _WORK + r")"
    rf"|{_WORK}\s+(?:(?!(?:مش|مو|لسه|غير|اللي)\s)\w+\s+){{0,3}}?"
    r"(?:(?:ات|ان)(?:عمل|ضاف|ظبط|رتب|قيد)(?:ت|وا|لك|له|لها)?|معموله?|(?:عمل|ظبط|رتب)(?:ت|نا)(?:ه|ها)(?:ولك|لك)?)(?!\w)"
)
_IS_READY = re.compile(
    rf"(?:{_OWN}|(?<!\w)(?:و|ف)?(?:ال)(?:حجز|ميعاد|موعد))\s+(?:(?!(?:مش|مو|لسه|غير|اللي)\s)\w+\s+){{0,3}}?"
    r"(?:جاهزه?(?!\w)(?!\s+(?:لل|علي\s+ال)?(?:تاكيد|حجز))|بقي\s+(?:باسم|بتاع|لحضرتك|ليك|لك|لابنك|لبنتك)|محفوظ|مضمون)"
    rf"|{_OWN}\s+(?:(?!(?:مش|مو|لسه|غير|اللي)\s)\w+\s+){{0,3}}?(?:موجود|تمام)(?!\w)"
    r"|(?<!\w)(?:و|ف)?بقي\s+(?:عندك|عند\s+حضرتك|ليك|لك|لحضرتك)\s+(?:حجز|ميعاد|موعد)(?!\w)"
)
# Claims with no verb: "you are booked for tomorrow", "your appointment is tomorrow with Dr. Mona".
_YOU = r"(?:حضرتك|حضراتكم|انت|انتي|انتم|(?:ابن|بنت|والد|والدت|مامت|مرات|جوز)ك)"
_WHEN_OR_WHO = (
    r"(?:(?:بعد\s+)?بكره|النهارده|يوم|الساعه|(?:ال)?(?:سبت|حد|اتنين|تلات|ثلاثاء|اربع|اربعاء|خميس|جمعه)|\d{1,2}(?::\d{2})?"
    r"|(?:مع|عند)\s+(?:ال)?(?:د|دكتور\w*))(?!\w)"
)
_IS_YOURS = re.compile(
    # Not "the time that suits you is booked", which means taken.
    rf"(?<!\w)(?:و|ف)?{_YOU}\s+(?:(?:كده|خلاص|دلوقتي|بقيت)\s+){{0,2}}محجوز(?:ه|ين)?(?!\w)"
    rf"|{_NOT_YOU}(?<!\w)(?:و|ف)?(?:سجل|قيد|حطي|حجز|دخل)(?:ت|نا)(?:(?:ك|كم)(?!\w)|\s+{_YOU}(?!\w))"
    r"|(?<!\w)(?:ال)(?:حجز|ميعاد|موعد)\s+(?:(?!(?:مش|مو|لسه|غير|اللي)\s)\w+\s+){0,2}?تمام(?!\w)"
    r"|(?<!\w)(?:الف\s+)?مبروك\s+(?:\w+\s+){0,2}?(?:ال)?(?:حجز|ميعاد|موعد)\w*"
    r"|(?<!\w)(?:خلاص|كده)\s+(?:(?:خلاص|كده|بقي)\s+)?(?:ال)(?:حجز|ميعاد|موعد)\s+(?:(?:ده|بقي)\s+){0,2}(?:بتاع(?:ك|كم|\s+حضرتك)|ليك|لك|لحضرتك)(?!\w)"
    r"|^(?:ال)(?:حجز|ميعاد|موعد)\s+(?:بقي\s+)?بتاع(?:ك|كم|\s+حضرتك)$"
    rf"|{_OWN}\s+(?:(?:هو|هيبقي|هيكون|بقي|كده|خلاص)\s+){{0,2}}{_WHEN_OR_WHO}"
)
# "The time that suits you", "I will move your appointment", "would you like your appointment".
_NOT_YOURS = re.compile(
    r"(?<!\w)(?:اللي\s+(?:\w+\s+){0,2}|(?:تحب\w*|عايز\w*|عاوز\w*|ممكن|اقدر|عشان|علشان|لو|ه\w{3,}|[انت](?:نقل|لغي|غير|اجل|عدل|اكد))\s+)$"
)
_DOCTOR_DOT = re.compile(r"(?<!\w)(د|dr)\.", re.IGNORECASE)
_READY_EN = re.compile(
    r"(?:appointment|booking|visit|reservation|cancellation)(?:'s|\s+is|\s+was|\s+has\s+been)\s+(?:(?:now|all)\s+)*(?:set|scheduled|ready|made|arranged|done|complete|in\s+place)(?!\w)"
    r"|(?<!\w)(?:both|they)(?:\s+(?:of\s+(?:them|you)|appointments|bookings|visits))?(?:'re|\s+are|\s+have\s+been)\s+(?:(?:now|all)\s+)*"
    rf"(?:{_DONE_EN}|set(?!\w)|scheduled)"
    r"|you(?:'re|\s+are)\s+(?:(?:now|all)\s+)*scheduled"
    r"|(?<!\w)(?:i|we)(?:'ve|\s+have)?\s+(?:(?:just|also|now|already)\s+)*(?:made|scheduled|arranged|added|created|set\s+up|put)\s+"
    r"(?:(?!(?:no|sure)\s)\w+\s+){0,5}?(?:appointment|booking|visit|reservation|cancellation)(?!\w)"
)

# --- The caller has an appointment, whatever the words. ---
# The patterns above know sentences. These know kinds: "we booked", "you are on the list", "yours is
# tomorrow", "we are waiting for you". Such a phrase is refused unless it asks, offers, denies or sets a
# condition, or has the one allowed form for an appointment that a tool found: "عند حضرتك ميعاد".
_W = r"(?:[\w':]+\s+)"
_B = r"(?<!\w)[وف]?"
_SLOT = r"(?:ال)?(?:حجز|ميعاد|موعد|كشف|زياره|دور)"
_YOURS = r"(?:معاك|معاكم|مع\s+حضرتك|لك|ليك|ليكي|لكم|ليكم|لحضرتك|لحضراتكم|بتاع(?:ك|كم|\s+حضرتك)|بتاعت(?:ك|كم|\s+حضرتك)|باسم(?:ك|كم|\s+حضرتك|\s+(?:ابن|بنت|والد|والدت)ك))"
_YOU_ANY = rf"(?:{_YOU}|اسم(?:ك|كم|\s+{_YOU})|بيانات(?:ك|كم|\s+{_YOU})|طلب(?:ك|كم|\s+{_YOU})|(?:حجز|ميعاد|موعد|كشف|زيار[هت]|دور)(?:ك|كم|\s+{_YOU}))"
_PUT_DOWN = (
    r"(?:(?:ات|ان)(?:حجز|سجل|اكد|ثبت|ضاف|قيد|كتب|حط|دون|حفظ|رتب|ظبط|لغي|نقل|اجل|عمل|مسح|شال|ضمن|نفذ|قبل|قفل|حدد)(?:ت|وا|نا)?"
    r"|(?:م|مت)(?:حجوز|سجل|وكد|اكد|ثبت|قيد|كتوب|ضاف|حفوظ|لغي|تسجل|تاكد)(?:ه|ين)?)"
)
_WE_DID = r"(?:حجز|سجل|اكد|ثبت|لغي|الغي|نقل|اجل|كتب|قيد|ضيف|ضف|اضف|دون|حفظ|ظبط|رتب|مسح|شل|حطي|ضمن|خلص|نفذ)(?:ت|نا)(?:ك|ه|ها|كم|ها?ولك|ه?الك|ل(?:ك|كم|حضرتك|ه|ها))?"
_HAS = re.compile(
    # "We booked", with nothing after it
    rf"{_B}{_WE_DID}(?!\w)"
    # "Your name is written down", "it is booked"
    rf"|{_B}{_YOU_ANY}\s+{_W}{{0,3}}?{_PUT_DOWN}(?!\w)"
    rf"|{_B}(?:ال)?(?:حجز|ميعاد|موعد|كشف|زياره|دور|الغاء|طلب|نقل)\s+{_W}{{0,3}}?(?!محجوز){_PUT_DOWN}(?!\w)"
    rf"|(?:^|(?:خلاص|كده|تمام|كله|حاجه|مبروك|الحمد\s+لله)\s+){_PUT_DOWN}(?:\s*{_YOURS})?(?=$|\s+(?!(?:من|ان|لو|علي|قبل|ل\w+)(?!\w)))"
    rf"|{_B}{_PUT_DOWN}\s+{_W}{{0,1}}?{_YOURS}(?!\w)"
    # "Your name is with us", "on the list"
    rf"|{_B}(?:اسم(?:ك|كم|\s+{_YOU})|{_YOU})\s+{_W}{{0,2}}?(?:عندنا|معانا|موجود|موجوده|نزل|(?:في|علي)\s+(?:\w+\s+)?(?:ال)?(?:جدول|قايمه|ليسته|دفتر|سيستم|نظام|مواعيد))(?!\w)"
    # "Yours is tomorrow", in both orders
    rf"|{_B}(?:(?:حجز|ميعاد|موعد|كشف|زيارت|دور)(?:ك|كم|\s+{_YOU})|{_SLOT}\s+{_YOURS})\s+{_W}{{0,3}}?{_WHEN_OR_WHO}"
    rf"|{_WHEN_OR_WHO}\s+{_W}{{0,3}}?(?:(?:حجز|ميعاد|موعد|كشف|زيارت|دور)(?:ك|كم|\s+{_YOU})|{_SLOT}\s+{_YOURS})(?!\w)"
    rf"|{_B}(?:ال)?(?:حجز|ميعاد|موعد|كشف|ساعه\s+[\d:]+)\s+{_W}{{0,2}}?(?:بقي|بقت|كده|خلاص)\s+{_YOURS}(?!\w)"
    rf"|{_B}(?:حجز|ميعاد|موعد|كشف)\s+(?:\w+\s+)?باسم(?:ك|\s+{_YOU})(?!\w)"
    rf"|{_B}(?:ليك|لك|لحضرتك)\s+(?:حجز|ميعاد|موعد|كشف)\s+{_W}{{0,2}}?{_WHEN_OR_WHO}"
    rf"|{_B}(?:خلاص|كده)\s+{_W}{{0,1}}?(?:عندك|عند\s+{_YOU}|معاك|مع\s+{_YOU})\s+(?:حجز|ميعاد|موعد|كشف)(?!\w)"
    # Only the word "ميعاد" is allowed after "عند حضرتك", and only for "you"
    rf"|{_B}(?:عندك|عندكم|عند\s+{_YOU}|معاك|مع\s+{_YOU})\s+(?:حجز|كشف|زياره)\s+{_W}{{0,2}}?{_WHEN_OR_WHO}"
    rf"|{_B}{_YOU}\s+(?:ليه|ليها|له|لها|ليك|لك|عنده|عندها)\s+{_SLOT}(?!\w)"
    r"|^(?:(?:و|خلاص|كده|تمام)\s+)*تمت?(?:\s+(?:يا\s+فندم|خلاص|بنجاح|الحمد\s+لله|الموضوع|المطلوب|كله|كل\s+حاجه))*$"
    rf"|(?:متفقين|اتفقنا)\s+علي\s+{_W}{{0,2}}?{_WHEN_OR_WHO}|{_B}(?:بلغ|عرف|قل|كلم)(?:ت|نا)\s*(?:ال|لل|ل)?(?:د|دكتور\w*)(?!\w)"
    r"|(?<!\w)[وف]?(?:[هبي]\w*(?:وصل|جيل|بعت)|وصل)\w*\s+(?:\w+\s+)?(?:رساله|تاكيد)"
    rf"|(?<!\w)[وف]?(?:تقدر\s+)?[اتين]?عتبر\w*\s+(?:\w+\s+)?(?:خلاص|تم|{_PUT_DOWN})(?!\w)"
    rf"|{_B}(?:ال)(?:حجز|ميعاد|موعد)\s+(?:\w+\s+)?(?:عندك|عند\s+{_YOU})$"
    # "We are waiting for you", "see you", "come tomorrow at five"
    rf"|{_B}(?:مست?ني(?:ين|ه|ا)?|هنست?ني|هيست?ني|هتست?ني|منتظر(?:ين)?|بنست?ني|في\s+انتظار|بانتظار)(?:ك|كم|كي|\s+{_YOU})(?!\w)(?!\s+(?:ترد|تقول|تاكد|تختار|تبعت))"
    rf"|{_B}(?:هنست?ناك|هيست?ناك|هتست?ناك|بنست?ناك|هنست?ناكم)(?!\w)"
    rf"|{_B}(?:ه?[نا]?شوف(?:ك|كم|\s+{_YOU})|(?:ه?تنور|ه?تشرف|نور|شرف)(?:نا|ونا)|تعالي?|احضري?|متت?اخر\w*)\s+{_W}{{0,3}}?{_WHEN_OR_WHO}"
    rf"|(?:ال)?(?:د|دكتور\w*)\s+{_W}{{0,2}}?(?:هيشوف|هتشوف|هيكشف\s+علي|هتكشف\s+علي|هيقابل|هتقابل)\s*(?:ك|{_YOU})\s+{_W}{{0,2}}?{_WHEN_OR_WHO}"
    rf"|{_B}(?:ال)?(?:حجز|ميعاد|موعد|الغاء|نقل)\s+(?:خلاص\s+|كده\s+)?(?:خلص|كمل|اكتمل|نجح|مشي|اتشال|راح|دخل|نزل|وصل|عدي)(?!\w)"
    # Yours, at the start of a phrase. What comes after it is about something that must be in the database.
    rf"|^(?:(?:و|خلاص|كده|تمام|اتفضل|طيب|يا|فندم)\s+){{0,3}}(?:حجز|ميعاد|موعد|زيار[هت])(?:ك|كم|\s+{_YOU})\s+(?!(?:مش|لسه|محتاج|غير|زي\s+ما)(?!\w))\w+"
    rf"|(?:رقم|رساله|تاكيد)\s+(?:ال)?(?:حجز|تاكيد|ميعاد)\s+{_W}{{0,2}}?[هو]\w*(?:وصل|جيل|بعت)\w*"
)
_WHEN_EN = r"(?:tomorrow|today|tonight|on\s+\w+|at\s+\d|with\s+(?:dr|doctor)|(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:next|this)\s+\w+|then|soon|there)(?!\w)"
_HAS_EN = re.compile(
    rf"(?<!\w)(?:your|his|her)\s+(?:\w+\s+)?(?:appointment|booking|visit|slot|reservation|check\s*up|time)(?:'s|\s+is|\s+will\s+be)\s+{_W}{{0,2}}?{_WHEN_EN}"
    rf"|(?<!\w)see(?:ing)?\s+you\s+{_W}{{0,1}}?{_WHEN_EN}|(?:we|i)(?:'ll|\s+will)\s+(?:be\s+)?see(?:ing)?\s+you|(?:expecting|waiting\s+for|expects?)\s+you(?!\w)(?!r)"
    r"|(?:will|'ll)\s+see\s+you|forward\s+to\s+(?:seeing|welcoming|meeting)\s+you"
    # Whatever is said about "your appointment" must be in the database.
    r"|(?<!\w)your\s+(?:\w+\s+)?(?:appointment|booking|reservation|visit)(?:'s|\s+(?:is|was|has|went|got|now|will\s+be))(?!\w)(?!\s+(?:not|unchanged|(?:still\s+)?the\s+same|still\s+there)(?!\w))"
    r"|(?<!\w)your\s+(?:\w+\s+)?(?:appointment|booking|visit)\s+with\s+(?:[\w':]+\s+){1,4}?(?:is|was|has)(?!\w)(?!\s+not(?!\w))"
    r"|(?<!\w)(?:i|we)(?:'ve|\s+have)?\s+(?:got\s+)?you\s+down|(?:you|we)(?:'re|\s+are)\s+(?:\w+\s+)?set(?!\w)|(?:knows?|told|expects?)\s+(?:\w+\s+){0,2}?you(?:'re|\s+are|'ll)(?!\w)|^(?:\w+\s+)?(?:appointment|booking)\s+(?:made|set|done|scheduled|complete\w*|saved)"
    r"|(?<!\w)(?:appointment|slot|spot|time|booking|\d{1,2}:\d{2})\s+is\s+(?:\w+\s+)?yours(?!\w)|you(?:'ve)?\s+got\s+(?:the|an|your)\s+(?:appointment|booking|slot)"
    r"|you\s+now\s+have|now\s+you\s+have|you(?:'ve|\s+have)\s+now\s+got|(?:receive|get|sent|send)\s+(?:you\s+)?(?:a|the|your)\s+(?:\w+\s+)?(?:confirmation|reminder)"
    r"|(?<!\w)you(?:'re|\s+are)\s+(?:(?:now|all|already)\s+)*(?:in|down|on)\s+(?:for|with|at|the|our)(?!\w)"
    r"|(?<!\w)(?:i|we)(?:'ve|\s+have)?\s+(?:(?:just|now|already)\s+)*(?:got|put|signed|pencil+ed|penciled|entered|registered|secured|locked|slotted|fit|fitted|squeezed|got)\s+(?:you|your|him|her)(?!\w)"
    r"|(?<!\w)(?:your|the)\s+(?:name|details|slot|spot|place|time|request)\s+(?:is|are|has\s+been|have\s+been|was)\s+(?:(?:now|all|already)\s+)*(?:on|in|down|with\s+us|saved|registered|recorded|reserved|secured|held|locked|entered|confirmed|booked|yours)(?!\w)"
    r"|(?<!\w)(?:that|this|it|all|everything)(?:'s|\s+is|\s+has\s+been)\s+(?:(?:now|all)\s+)*(?:\w+ly\s+)?(?:booked|confirmed|sorted|done|set|locked\s+in|taken\s+care\s+of|arranged|saved|reserved|cancell?ed|moved)(?!\w)"
    rf"|(?<!\w)you(?:'re|\s+are)\s+(?:(?!not\s)\w+\s+){{0,2}}?{_DONE_EN}"
    r"|(?<!\w)(?:i|we)(?:'ve|\s+have)?\s+(?:\w+\s+)?(?:took|taken|handled|sorted|finali[sz]ed|completed|finished|processed|secured|got|placed|submitted)\s+(?:care\s+of\s+)?(?:\w+\s+){0,2}?(?:appointment|booking|visit|reservation|cancellation|change)(?!\w)"
    r"|consider\s+it\s+(?:done|booked)|(?:slot|spot|time)\s+is\s+(?:now\s+)?yours|you(?:'re|\s+are)\s+(?:now\s+)?(?:registered|enrolled|signed\s+up|reserved|good\s+to\s+go|on\s+the)"
    r"|^(?:(?:ok|okay|great|good|perfect|and|so|all)\s+)*(?:all\s+)?(?:booked|confirmed|scheduled|reserved)(?:\s+(?:in|for|on|at|with)(?!\w).*)?$"
)
# Any other statement with "you" and a day or time in it. New ways to say "you are booked" are found here,
# so it needs a word that shows an offer, a wish, a search or the clinic's hours to pass.
_DAY_OR_TIME = re.compile(
    r"(?<!\w)(?:بكره|النهارده|(?:يوم\s+)?(?:ال)(?:سبت|حد|اتنين|اثنين|تلات|ثلاثاء|اربع|اربعاء|خميس|جمعه)|الساعه\s+\w+|\d{1,2}:\d{2})(?!\w)"
    r"|(?<!\w)(?:tomorrow|today|tonight|(?:mon|tues|wednes|thurs|fri|satur|sun)day|at\s+\d{1,2})(?!\w)"
)
_TO_YOU = re.compile(
    rf"(?<!\w)[وفبل]{{0,2}}(?:{_YOU})(?!\w)|(?<!\w)(?:انك|انكم|هت(?:كون|يجي|قابل|دخل|كشف|روح)\w*|ليك|لك|ليكم|لكم|بيك|بيكم|معاك|معاكم|بتاعت?(?:ك|كم)|(?:حجز|ميعاد|موعد|اسم|دور)(?:ك|كم))(?!\w)"
    r"|(?<!\w)(?<!thank )(?:you|your|yours|you're|you've)(?!\w)|^(?:please\s+)?(?:come|arrive|be\s+here)(?!\w)"
)
_NOT_PROMISED = re.compile(
    r"(?<!\w)[وف]?(?:عند\s+حضرتك|عندك|فاضي\w*|متاح\w*|مناسب\w*|اقرب|لاقيت\w*|لقيت\w*|ملقتش|شايف|موجود\w*|شغال\w*|مواعيد|عندنا|عندي|في|فيه|مفيش|مافيش"
    r"|مش|لسه|غير|لو|ممكن|[اتين]قدر\w*|عايز\w*|عاوز\w*|محتاج\w*|[بت]?تحب\w*|[هاني]{1,2}(?:حجز|سجل|نقل|لغي|شوف|دور|راجع|جهز|اكد|عرض|ساعد|غير|لاقي|بحث)\w*"
    r"|[تب]?قصد\w*|قلت\w*|قال\w*|طلبت\w*|اخترت|اختار|اختيار\w*|محجوز\w*|اجازه|[هيت]\w*(?:تصل|كلم|تواصل|رجع)\w*|[بيت]{1,2}(?:فتح|قفل|شتغل|بدا|خلص)\w*)(?!\w)"
    r"|(?<!\w)(?:you\s+have\s+an?\s+appointment|free|available|open\w*|close\w*|can|could|would|may|might|if|want\w*|like|prefer\w*|suit\w*|works?|offer|slots|times"
    r"|mean\w*|said|asked|chose|not|no|nothing|need|before|busy|taken|holiday|call|contact|let|i'll|shall|unchanged|\w+n't)(?!\w)"
)
_ASKING = re.compile(
    r"(?<!\w)(?:هل|تحب\w*|يناسب\w*|تفضل\w*|امتي|انهي|مين|فين|قبل\s+كده)(?!\w)|^(?:do|does|did|is|are|would|shall|should|can|could|when|which|what)(?!\w)"
)
# Right before the claim: a condition, a wish, a promise, a denial, or a description ("the name you booked with")
_NOT_TOLD = re.compile(
    r"(?<!\w)[وف]?(?:لو(?!\s+سمحت)|لما|اول\s+ما|لحد\s+ما|بعد\s+ما|قبل\s+ما|اقرب|انسب|عشان|علشان|لازم|ممكن|اقدر|نقدر|تقدر|عايز\w*|عاوز\w*|محتاج\w*|اللي|الي"
    r"|مش|مو|لسه|غير|مفيش|مافيش|محدش|ولا|شايف|لاقي|لقيت|[هحانتي](?:حجز|سجل|اكد|لغي|نقل|غير|عدل|اجل|راجع|شوف|لاقي|دور)\w*|(?:ل|ب|في|عن|من)"
    r"|if|when|once|after|before|not|to|until|unless|no|nothing|as\s+soon\s+as|\w+n't)\s+(?:[\w':]+\s+)?$"
)
_DENIES_AFTER = re.compile(r"(?<!\w)(?:مش|لسه|غير|مناسب|فاضي|متاح|not|yet)(?!\w)|\w+n't(?!\w)")
_FOR_ANOTHER = re.compile(
    r"^\s*(?:ل|ب?اسم\s+)?(?:لحد|لمريض|لشخص|حد|مريض|شخص)(?!\w)|^\s+(?:بيه|بيها|عليه|لحد|لمريض|لشخص)(?!\w)"
)
_RIGHT_EN = re.compile(r"(?<!\w)(?:right|ok|okay|correct)$")


def _tells_of_appointment(norm: str, question: bool) -> bool:
    """`norm` is one phrase. It says that the caller has an appointment, or that one was changed."""
    if question and not (_ASKS_AGREEMENT.search(norm) or _RIGHT_EN.search(norm)):
        return False
    if _ASKING.search(norm):
        return False
    for pattern in (_HAS, _HAS_EN):
        for match in pattern.finditer(norm):
            if _NOT_TOLD.search(norm[: match.start()] + " " if match.start() else ""):
                continue
            if _DENIES_AFTER.search(match[0]) or _FOR_ANOTHER.search(norm[match.end() :]):
                continue
            return True
    return bool(_DAY_OR_TIME.search(norm) and _TO_YOU.search(norm) and not _NOT_PROMISED.search(norm))


_CLAUSE = re.compile(r"([^.,!?;؟،؛\n]+)([.,!?;؟،؛\n]?)")
_IF = re.compile(r"(?<!\w)(?:لو(?!\s+سمحت)|لما|اول\s+ما|لحد\s+ما|مفيش|مافيش)\s+(?:\w+\s+)?$")
_ASKS_AGREEMENT = re.compile(r"(?<!\w)(?:تمام|صح|ماشي|اوكي|اتفقنا)(?!\w)")
# The one allowed form for an appointment, and only when a tool found or saved one in this call.
_HAS_APPOINTMENT = re.compile(
    rf"(?<!\w)[وف]?(?:عندك|عندكم|عند\s+{_YOU}|معاك|مع\s+{_YOU})\s+(?:\w+\s+)?(?:ال)?ميعاد(?:ين)?(?!\w)"
    r"|(?<!\w)you(?:'ve|\s+(?:(?:already|still|now)\s+)?have)\s+(?:(?:got|already|still)\s+)*(?:an?|one|two|the|your)\s+(?:\w+\s+)?(?:appointment|booking|visit)s?(?!\w)"
)
_PHRASE_END = re.compile(r"[.,!?:;؟،؛\n]|\s[-–—]\s")
_TOLD_STAFF = re.compile(
    r"(?<!\w)(?:و|ف)?(?:بلغت|بلغنا|ابلغت|عرفت)\s+(?:ال)?(?:استقبال|عياده|موظف\w*|سكرتير\w*)"
    r"|(?:استقبال|عياده|موظف\w*|سكرتير\w*)\s+(?:\w+\s+)?(?:اتبلغ\w*|عرف|عرفوا|خد\s+خبر|خدوا\s+خبر)(?!\w)"
    r"|(?<!\w)(?:تم|اتم)\s+(?:ابلاغ|تبليغ)|(?<!\w)(?:و|ف)?(?:بلغتهم|بلغناهم)"
    # A promise to tell them needs the callback too, because that is what tells them.
    r"|(?<!\w)(?:و|ف)?ه(?:بلغ|عرف)\s+(?:ال)?(?:استقبال|عياده|موظف\w*|سكرتير\w*)"
    r"|(?<!\w)(?:و|ف)?هخلي\s+(?:\w+\s+){1,3}?[يت](?:كلم|تصل|تواصل)\w*"
    r"|(?<!\w)i(?:\s+will|'ll)\s+(?:tell|inform|notify|let)\s+(?:the\s+)?(?:reception|clinic|staff|team)"
    r"|(?<!\w)(?:و|ف)?ه[ين](?:كلم|تصل|تواصل)\w*"
    # With ت it can also mean "you will talk to", so it needs "you" after it.
    r"|(?<!\w)(?:و|ف)?هت(?:كلم(?:ك|كم|\s+حضرتك)(?!\w)|(?:تصل|تواصل)\s+(?:بيك|بيكم|بحضرتك|معاك|معاكم|مع\s+حضرتك))"
    r"|(?<!\w)(?:و|ف)?ه[ينت](?:رد|ردوا|رجع|رجعوا)\s*(?:عليك|علي\s+حضرتك|لك|لكم|ليك|لحضرتك)(?!\w)"
    r"|i(?:'ve|\s+have)?\s+(?:told|alerted|notified|informed)\s+the"
    r"|(?:reception\w*|clinic|staff|team)\s+(?:has|have)\s+been\s+(?:told|notified|informed|alerted)"
    r"|(?<!\w)(?:i|we|they|he|she|someone|somebody|reception\w*|clinic|staff|team|doctor|person)(?:\s+will|'ll|\s+(?:is|are)\s+going\s+to)\s+(?:\w+\s+)?(?:call|contact|phone|ring|reach|get\s+back\s+to|be\s+in\s+touch)(?!\w)"
    r"|(?<!\w)i(?:\s+will|'ll)\s+(?:have|ask|get)\s+(?:\w+\s+){1,3}?(?:call|contact)\s+you"
    r"|you(?:\s+will|'ll)\s+(?:get|receive)\s+a\s+call"
)
_MEDICINE = re.compile(
    r"بروفين|ايبوبروفين|باراسيتامول|بنادول|كيتوفان|كتافلام|كاتافلام|فولتارين|اسبرين|اوجمنتين|اموكسيسيلين|فلاجيل"
    r"|مضاد\s+حيوي|مضادات\s+حيويه|مسكن\w*"
    r"|ibuprofen|brufen|paracetamol|panadol|aspirin|antibiotic\w*|painkiller\w*|augmentin|amoxicillin|cataflam"
)

_HOURS = {
    "واحده": 1, "اتنين": 2, "اثنين": 2, "تلاته": 3, "ثلاثه": 3, "اربعه": 4, "خمسه": 5, "سته": 6, "سبعه": 7,
    "تمانيه": 8, "ثمانيه": 8, "تسعه": 9, "عشره": 10, "حداشر": 11, "اتناشر": 12,
}  # fmt: skip
_PLUS = {"نص": 30, "ربع": 15, "تلت": 20, "خمسه": 5, "عشره": 10}
_HOUR_WORD = "|".join(_HOURS)
_PLUS_WORD = "|".join(_PLUS)
_TAIL = rf"(?:\s+(?P<sign>و|الا)\s*(?P<extra>{_PLUS_WORD}))?(?!\w)"
_CLOCK = re.compile(r"(?<!\d)(?P<h>\d{1,2}):(?P<m>\d{2})(?!\d)")
_AFTER_HOUR = re.compile(rf"(?:الساعه|ساعه)\s+(?:(?P<h>\d{{1,2}})(?![\d:])|(?P<w>{_HOUR_WORD})(?!\w)){_TAIL}")
_WORD_AND_PART = re.compile(rf"(?<!\w)(?P<w>{_HOUR_WORD})\s+(?P<sign>و|الا)\s*(?P<extra>نص|ربع|تلت)(?!\w)")
_ENGLISH_HOUR = re.compile(r"(?<![\d:])(?P<h>\d{1,2})\s*(?:am|pm|o'clock)(?!\w)")
_MONTHS = (
    "يناير فبراير مارس ابريل مايو يونيو يوليو اغسطس سبتمبر اكتوبر نوفمبر ديسمبر "
    "january february march april may june july august september october november december"
).split()
_DATE = re.compile(rf"(?<!\d)(\d{{1,2}})\s+({'|'.join(_MONTHS)})(?!\w)")
_BIG_NUMBER = re.compile(r"\d[\d, ]*\d")


def times_in(text: str) -> set[Time]:
    """Clock times on a 12-hour dial, so that 17:30 and 5:30 are the same."""
    norm = normalize(text)
    found: set[Time] = set()
    for match in _CLOCK.finditer(norm):
        found.add((int(match["h"]) % 12, int(match["m"])))
    for pattern in (_AFTER_HOUR, _WORD_AND_PART):
        for match in pattern.finditer(norm):
            groups = match.groupdict()
            hour = int(groups["h"]) if groups.get("h") else _HOURS[match["w"]]
            minutes = _PLUS[match["extra"]] if match["extra"] else 0
            total = hour * 60 + (minutes if match["sign"] == "و" else -minutes)
            found.add((total // 60 % 12, total % 60))
    for match in _ENGLISH_HOUR.finditer(norm):
        found.add((int(match["h"]) % 12, 0))
    return found


def dates_in(text: str) -> set[tuple[int, int]]:
    return {(int(day), _MONTHS.index(month) % 12) for day, month in _DATE.findall(normalize(text))}


def numbers_in(text: str) -> set[str]:
    """Numbers of three digits or more: prices and phone numbers."""
    norm = normalize(re.sub(r"(?<=\d)[,٬](?=\d{3})", "", text))
    norm = _DATE.sub(" ", _CLOCK.sub(" ", norm))
    joined = {re.sub(r"\D", "", m) for m in _BIG_NUMBER.findall(norm)}
    single = set(re.findall(r"\d{3,}", norm))
    return {n for n in joined | single if len(n) >= 3}


class Sources:
    """The times, dates and numbers the model was given: clinic details, API answers, caller's words."""

    def __init__(self) -> None:
        self._times: set[Time] = set()
        self._dates: set[tuple[int, int]] = set()
        self._numbers: set[str] = {"123"}

    def add(self, text: str) -> None:
        self._times |= times_in(text)
        self._dates |= dates_in(text)
        self._numbers |= numbers_in(text)

    def unknown_in(self, text: str) -> bool:
        spoken = {n for n in numbers_in(text)}
        # "300 600" can be read as one number or two. Accept a number when its parts are known.
        unknown_numbers = {
            n for n in spoken - self._numbers if not any(k != n and k in n for k in spoken & self._numbers)
        }
        return bool(times_in(text) - self._times or dates_in(text) - self._dates or unknown_numbers)


def _claims_made(text: str) -> bool:
    # The dot in "د. منى" does not end a phrase.
    for clause, end in _CLAUSE.findall(_DOCTOR_DOT.sub(r"\1 ", text)):
        norm = normalize(clause)
        if _READY_EN.search(norm):
            return True
        question = end in {"?", "؟"}
        if _tells_of_appointment(norm, question):
            return True
        for pattern in (_MADE_IT, _IS_READY, _IS_YOURS):
            for match in pattern.finditer(norm):
                before = norm[: match.start()]
                if _IF.search(before) or "قبل كده" in norm:
                    continue
                if pattern is _IS_YOURS and _NOT_YOURS.search(before):
                    continue
                # "Did you make a booking?" is spelled like "I made a booking", unless it says for whom.
                to_you = match.groupdict().get("to_you") or _ASKS_AGREEMENT.search(before)
                asks = _ASKS_AGREEMENT.search(norm[match.end() :])
                if question and not to_you and not asks:
                    continue
                return True
    return False


def claims_saved(text: str) -> bool:
    """The sentence says that something was booked, moved or cancelled."""
    return (
        _SAVED.search(normalize(text)) is not None
        or any(_SAVED_SHORT.search(normalize(part)) for part in _PHRASE_END.split(text))
        or _claims_made(text)
    )


def _names_an_appointment(text: str) -> bool:
    for clause, end in _CLAUSE.findall(_DOCTOR_DOT.sub(r"\1 ", text)):
        norm = normalize(clause)
        found = _HAS_APPOINTMENT.search(norm)
        if (
            not found
            or _IF.search(norm[: found.start()])
            or re.search(r"(?<!\w)(?:if|when)\s+$", norm[: found.start()])
        ):
            continue
        if end not in {"?", "؟"} or _ASKS_AGREEMENT.search(norm):
            return True
    return False


# The model's notes to itself, which the real one sometimes wrote before the answer.
_THOUGHTS = re.compile(r"(?<!\w)[وفبل]?(?:ل|ال)متصل(?!\w)|(?<!\w)the\s+caller(?!\w)|(?<!\w)(?:ال)?اداه(?!\w)")
# Telling the caller that a symptom is nothing is medical advice.
_REASSURES = re.compile(
    r"(?<!\w)(?:ده|دي|شيء|امر|حاجه)\s+(?:\w+\s+)?(?:طبيعي\w*|بسيطه)(?!\w)|(?:that's|is)\s+normal(?!\w)"
)


def _mostly_arabic(text: str) -> bool:
    return len(re.findall(r"[\u0621-\u064A]", text)) > len(re.findall(r"[A-Za-z]", text))


def problem_in(
    text: str, *, sources: Sources, staff_told: bool, has_appointment: bool, english: bool = False
) -> str | None:
    """Why this sentence must not be said, in words the model can act on, or None.

    A claim that something was saved is refused even after a real booking in the same call, because it may
    be about another one. Only the code says that something was saved.
    """
    norm = normalize(text)
    if _THOUGHTS.search(norm) or re.search(r"[a-z]+_[a-z]+", text):
        return "كتبت كلام لنفسك أو اسم أداة. اكتب الجملة اللي هتتقال للمتصل بس، وكلّمه هو مباشرة."
    if english and _mostly_arabic(text):
        return "المتصل بيتكلم إنجليزي. اكتب الرد كله بالإنجليزي."
    if _REASSURES.search(norm):
        return "طمنت المتصل على عرض، ودي نصيحة طبية. قول إن الدكتور هو اللي يحدد. ولو في خطر استخدم report_emergency."
    if claims_saved(text):
        return (
            "قلت إن في حجز أو تغيير اتسجل، والكلام ده النظام بس اللي بيقوله. لأي حجز أو تغيير جديد لازم أداة "
            "prepare الأول. ولو قصدك إن الميعاد مش فاضي، قول إنه محجوز. "
            "ولو بتقول ميعاد قديم الأداة لقته، قول: عند حضرتك ميعاد كذا."
        )
    if not has_appointment and _names_an_appointment(text):
        return (
            "قلت إن عند المتصل ميعاد، ومفيش أداة لقت ميعاد في المكالمة دي. استخدم find_my_appointments الأول."
        )
    if not staff_told and _TOLD_STAFF.search(norm):
        return "قلت إن الاستقبال اتبلّغ أو هيكلم المتصل، وده محصلش. استخدم request_callback الأول."
    if _MEDICINE.search(norm):
        return "ذكرت دوا. ممنوع أي كلام عن أدوية أو علاج."
    if sources.unknown_in(text):
        return "ذكرت وقت أو تاريخ أو رقم مش موجود في معلومات العيادة ولا في رد أداة. متقولش غير اللي قدامك."
    return None
