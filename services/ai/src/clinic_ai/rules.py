"""Checks on what the caller said that must not depend on the model.

They match words. They do not understand a sentence, so the emergency check prefers a false alarm to
a miss, and the check for "yes" prefers asking again to a wrong booking.
"""

import re
from itertools import pairwise
from typing import Literal

from .textnorm import has_arabic, latin_digits, normalize

Language = Literal["ar", "en"]
Answer = Literal["yes", "no", "unclear"]
ProposalKind = Literal["book", "reschedule", "cancel"]

# --- Emergencies (R-3). Patterns run on normalized text: ه for ة, ا for أ, ي for ى. ---

_NOT_ABLE = r"(?:مش|مو|ما|م)\s*(?:قادر\w*|عارف\w*|بيقدر|بتقدر|بقدر|بعرف|بيعرف|بتعرف)"


def _not_doing(verbs: str) -> str:
    """Someone does not do this: مش بيرد، مبيردش، مبقاش يرد، بطل يرد."""
    return (
        rf"(?:(?:مش|مو|ما|مبقاش|مبقتش|مابقاش|مابقتش|بطل|بطلت)\s*(?:راضي\w*\s+)?ب?[يت](?:{verbs})\w*"
        rf"|(?:م|ما|ما\s)ب[يت](?:{verbs})\w*ش)(?!\w)"
    )


# "The clinic does not answer" is a complaint. "My son does not answer" may be an emergency.
_PERSON = (
    r"(?<!موبايل )(?<!تليفون )(?<!رقم )(?<!\w)(?:و|ف)?(?:ابني|بنتي|ابويا|ابوي|والدي|بابا|امي|والدتي|ماما|اخويا|اختي"
    r"|جوزي|مراتي|جدي|جدتي|جدو|تيته|خالي|خالتي|عمي|عمتي|حماتي|حمايا|صاحبي|صاحبتي"
    r"|(?:ال)?(?:طفل|طفله|ولد|بنت|بيبي|راجل|ست|عيل|عيله))(?!\w)"
)
_BY_PHONE = r"(?!\s+(?:\w+\s+)?(?:في|علي|ع)\s*(?:ال)?(?:تليفون|موبايل|واتس\w*|رساي\w*))"
_CHEST = r"(?:ال)?صدر(?:ي|ه|ها|ك)?(?!\w)"
_THROAT = r"(?<!\w)(?:و|ف)?(?:زوري|زوره|زورها|حلقي|حلقه|حلقها)"
_VEHICLE = r"(?:ال)?(?:عربيه|عربيات|موتوسيكل|ميكروباص|توكتوك|اتوبيس|تاكسي|قطر)(?!\w)"
_NONE = r"(?<!مفيش )(?<!مافيش )(?<!معنديش )(?<!ماعنديش )(?<!معندوش )(?<!معندهاش )(?<!غير )(?<!بدون )(?<!ولا )"
_FACE = r"(?<!\w)(?:و|ف|ب)?(?:وش(?:ي|ه|ها)|خد(?:ي|ه|ها)|(?:ال)?(?:وش|خد))(?!\w)"
_SWOLLEN_AR = r"(?:وارم\w*|متورم\w*|تورم|و?ورم\w*|بيورم|منفوخ\w*|انتفاخ)(?!\w)"
# Swelling of the face is an ordinary reason to book. With one of these it is not.
_SWELLING_SIGN = (
    rf"(?:{_NONE}(?<!\w)(?:و|ف|ب)?(?:ال)?(?:حراره|حرارتي|حرارته|حرارتها|سخونيه)(?!\w)"
    rf"|{_NOT_ABLE}\s+(?:\w+\s+)?[اينت]*(?:فتح|شوف)\w*|لحد\s+(?:\w+\s+)?(?:عين|رقبت)\w+"
    r"|عين(?:ي|ه|ها)\s+(?:\w+\s+)?(?:قافله|مقفوله|قفلت|اتقفلت))"
)
_PILLS = r"(?:ال)?(?:برشام|حبوب|اقراص|منوم\w*|مهدي\w*|مسكن\w*|باراسيتامول|بنادول|بروفين|دوا|ادويه)(?!\w)"
_TOOK = r"(?<!\w)(?:و|ف)?(?:خد|اخد|واخد|بلع|شرب|كل)(?:ت|نا|ه|وا)?(?!\w)"
_WHOLE = r"(?:كامله?|كلها|كله|بحالها|بحاله)(?!\w)"
_FROM_PAIN = r"(?!\s+(?:من\s+)?(?:ال)?(?:وجع|الم|ضحك|خوف|رعب|في|كسوف))"

_EMERGENCY = [
    r"نزي+ف",
    r"(?<!\w)(?:و|ف)?(?:ب|ا)?[يتن]?ن+زف(?:\w{0,3})(?!\w)",
    r"(?:ال)?دم\s+(?:\w+\s+){0,2}(?:مش|مبي|مابي|ما)\s*(?:راضي\s+)?(?:بي|ي)?\s*(?:و?قف|بطل|سكت)",
    r"(?:ال)?دم\s+(?:\w+\s+){0,2}(?:مبيقفش|مبيوقفش|مابيقفش|مابيوقفش|مبيبطلش|ما بيقفش|ما بيوقفش)",
    r"غرقان\w*\s+(?:في\s+)?(?:ال)?دم",
    _NOT_ABLE
    + r"\s+(?:\w+\s+){0,2}[اينت]*(?:تنفس|اخد\s+نفس\w*|خد\s+نفس\w*|ياخد\s+نفس\w*|بلع|فتح\s+(?:بقي|بقه|بقها|بوقي))",
    r"(?:مبي|مابي|ما\s*بي|مبا|مبت|مابت|مب)\w*تنفس\w*ش|مش\s+(?:بي|بت)تنفس",
    r"(?:نفسي|نفسه|نفسها)\s+(?:بيتقطع|مقطوع|مكتوم|بيضيق|ضايق|ضيق)|ضيق\s+(?:في\s+)?(?:ال)?(?:تنفس|نفس)|بختنق|بيختنق|بتختنق|اختناق|بتخنق|بيتخنق",
    r"(?:مغمي|مغمى|اغمي|اغما|غمي)\s*(?:علي\w*)?|اغماء|فاقد\w*\s+(?:ال)?وعي|فقد\w*\s+(?:ال)?وعي|غاب\w*\s+عن\s+(?:ال)?وعي|غيبوبه|مش\s+بيرد\s+ولا\s+بيتحرك",
    r"(?:وجع|الم|بيوجعني|واجعني|نغزه|ضغط)\s+(?:\w+\s+){0,2}(?:في\s+)?(?:صدري|صدره|صدرها|الصدر)|صدري\s+(?:بيوجعني|واجعني)",
    r"جلطه|ازمه\s+قلبيه|سكته|ذبحه\s+صدريه|تشنج\w*|متشنج\w*|نوبه\s+صرع",
    r"(?<!م)حادثه|خبطته\s+عربيه|خبطتني\s+عربيه|خبطتها\s+عربيه",
    r"(?:رقبتي|رقبته|رقبتها|زوري|زوره|زورها|لساني|لسانه|لسانها|عيني|عينه|عينها)\s+(?:\w+\s+){0,2}(?:وارم\w*|ورم\w*|بتورم|بيورم|منفوخ\w*)",
    r"(?:ورم|تورم)\s+(?:\w+\s+){0,2}(?:رقبتي|رقبته|رقبتها|الرقبه|زوري|الزور|لساني|اللسان)",
    r"حساسيه\s+(?:\w+\s+){0,3}(?:شديده|جامده|فظيعه|رهيبه)",
    r"تسمم|(?:شرب|بلع|شربت|بلعت)\s+(?:\w+\s+){0,1}(?:كلور|سم|بطاريه|منظف|شريط)",
    r"(?:فكي|فكه|فكها|الفك)\s+(?:\w+\s+)?(?:مكسور|اتكسر|انكسر)|كسر\s+(?:في\s+)?(?:ال)?فك",
    _THROAT
    + r"\s+(?:\w+\s+){0,2}(?:بيقفل\w*|بتقفل\w*|بيتقفل|اتقفل|قفل|قافل|مقفول|مقفل|بيتسد|اتسد|مسدود|بيضيق|ضاق|بيتخنق)(?!\w)",
    _PERSON
    + r"\s+(?:\w+\s+){0,4}?[وف]?"
    + _not_doing("رد|تحرك|صحي|فوق|ستجيب|نطق")
    + r"(?!\s+(?:بدري|الصبح|كتير))"
    + _BY_PHONE,
    # "Why does he not answer?" is usually about the clinic, so "he" and "she" need another verb.
    r"(?<!\w)(?:هو|هي)\s+" + _not_doing("تحرك|صحي|فوق|ستجيب|نطق"),
    # After a fall, also "I cannot move".
    r"(?<!\w)(?:و|ف)?(?:وقع|وقعت|وقعنا)\s+(?:\w+\s+){0,4}?(?:و)?(?:"
    + _not_doing("رد|تحرك|صحي|فوق|ستجيب|نطق|تكلم|قوم")
    + r"|(?:مش|مو)\s*(?:قادر\w*|عارف\w*)\s+[اينت]*(?:تحرك|حرك|قوم|قف|اقف|رد)\w*|مش\s*(?:ب|بت)تحرك)",
    r"(?<!\w)(?:و|ف|ب)?(?:ال)?(?:كتمه|كتم|كاتم|كتمان|ضيقه?|تقل|قبضه|خنقه|طبقه)\s+(?:\w+\s+){0,2}?" + _CHEST,
    r"(?<!\w)صدر(?:ي|ه|ها)\s+(?:\w+\s+){0,2}?(?:مكتوم|كاتم\w*|ضيق|ضايق|بيضيق|مقفول|قافل|بيقفل|مقبوض|مطبق|طابق|بيوجعه|بيوجعها|واجعه|واجعها)(?!\w)",
    r"(?<!\w)(?:و|ف)?(?:ات)?(?:خبط|دهس|داس|صدم)\w*\s+(?:\w+\s+){0,1}?(?:ب|في\s+|من\s+)?" + _VEHICLE,
    # "The car crashed, so I cannot come" is not an emergency, so somebody must have been hit.
    r"(?<!\w)(?:و|ف|ب)?"
    + _VEHICLE
    + r"\s+(?:(?:دهس|داس)\w*|(?:خبط|صدم)ت?(?:ني|ه|ها|نا|هم)(?!\w)|(?:خبط|صدم)ت?\s+(?:في\s+)?"
    + _PERSON
    + r")",
    r"(?<!\w)(?:و|ف)?اتدهس\w*",
    r"(?<!\w)(?:و|ف)?(?:الحق(?:و)?(?:ني|نا)|الحقيني|الحقينا|انجد(?:و)?(?:ني|نا)|انقذ(?:و)?(?:ني|نا)|[يت]لحق(?:ني|نا)|النجده)(?!\w)(?!\s+(?:ب|في\s+)(?:(?:اي|اقرب|اول|احسن)\s+)?(?:ال)?(?:ميعاد|موعد|حجز|كشف))",
    r"انتحر|انتحار|هنتحر",
    r"(?<!\w)\w{0,3}(?:نهي|نهيت|قتل|قتلت|موت|موتت|وذي|اذي|خلص\s+(?:علي|من))\s+(?:حيات|نفس|روح)(?:ي|ه|ها)(?!\w)",
    r"(?:عايز\w*|عاوز\w*|نفسي)\s+(?:اموت|يموت|تموت)(?!\w)" + _FROM_PAIN,
    r"(?:مش|مو)\s+(?:عايز\w*|عاوز\w*)\s+(?:اعيش|يعيش|تعيش|اكمل\s+حيات\w*)(?!\w)",
    r"(?<!\w)(?:بيموت|بتموت)(?!\s+(?:من\s+)?(?:ال)?(?:وجع|الم|ضحك|خوف|رعب|في))(?!\w)",
    r"(?:ال)?اسعاف",
    r"(?<!مش )(?<!مفيش )(?<!مش حاله )(?<!مفيش حاله )(?<!\w)(?:(?:ال)?طواري?|(?:حاله\s+)?طاريه?)(?!\w)",
    # Trouble breathing or swallowing. Not "نفس" without "ال": it also means "the same".
    _NONE
    + r"(?<!\w)(?:و|ف|ب)?(?:ال)?صعوب\w*\s+(?:\w+\s+){0,2}?(?:في\s+)?(?:(?:ال)?(?:تنفس|بلع)|النفس)(?!\w)",
    r"(?:تنفس|بلع|اخد\s+نفسي|ياخد\s+نفسه|تاخد\s+نفسها)\s+(?:\w+\s+)?بصعوبه",
    _NONE + r"(?<!\w)(?:و|ف|ب)?(?:مشكله\s+في\s+(?:ال)?(?:تنفس|بلع)|كرشه\s+نفس)(?!\w)",
    # A swollen face with a sign that it is spreading
    rf"^(?=.*(?:{_FACE}\s+(?:\w+\s+){{0,2}}?{_SWOLLEN_AR}|{_SWOLLEN_AR}\s+(?:\w+\s+){{0,2}}?{_FACE}))(?=.*{_SWELLING_SIGN})",
    # A face that droops on one side
    r"(?<!\w)(?:و|ف)?(?:وش(?:ي|ه|ها)?|بق(?:ه|ها)|بوق(?:ي|ه|ها))\s+(?:\w+\s+){0,2}?(?:مايل\w*|معووج\w*|معوج\w*|اتعوج\w*|ملووح|اتلوح)(?!\w)(?!\s+لل)",
    r"face\s+(?:\w+\s+){0,2}?droop\w*",
    # Much blood that somebody cannot stop, or that fills the mouth
    r"(?<!\w)(?:و|ب)?(?:ال)?دم\s+(?:\w+\s+){0,5}?(?:و|ف)?" + _NOT_ABLE + r"\s+[اين]?وقف\w*",
    _NOT_ABLE + r"\s+[اين]?وقف\w*\s+(?:ال)?(?:دم|نزيف)(?!\w)",
    r"(?<!\w)(?:و)?(?:ال)?دم\s+(?:كتير|جامد|غزير)\s+(?:\w+\s+)?(?:نازل|بينزل|طالع|بيطلع)(?!\w)"
    r"|(?<!\w)(?:و)?(?:نازل|بينزل|طالع|بيطلع)\s+(?:\w+\s+){0,3}?دم\s+(?:كتير|جامد|غزير)(?!\w)",
    r"(?:بقي|بقه|بقها|بوقي|بوقه|بوقها)\s+(?:مليان\w*|كله)\s+دم(?!\w)",
    # A whole box of pills. A finished course of antibiotics is ordinary.
    rf"{_TOOK}\s+(?:علبه|شريط|ازازه)\s+(?:{_WHOLE}\s+)?{_PILLS}(?!\s+(?:ال)?مضاد)\s+(?:\w+\s+)?{_WHOLE}",
    rf"{_TOOK}\s+(?:(?:علبه|شريط|ازازه)\s+{_WHOLE}\s+(?:من\s+)?|كل\s+(?:ال)?(?:علبه|شريط)\s+(?:بتاع\w*\s+)?|كل\s+){_PILLS}(?!\s+(?:ال)?مضاد|\s+اللي\s+(?:كتب|الدكتور))",
    r"(?<!\w)(?:و|ف)?بلعت?\s+(?:علبه|شريط|حبوب|برشام|اقراص)(?!\w)|جرعه\s+(?:زايده|زياده)",
    r"(?:took|taken|swallowed)\s+(?:a|an|the|my|his|her)\s+(?:whole|entire|full)\s+(?:box|bottle|pack|packet|strip)(?!\w)(?!\s+of\s+(?:\w+\s+)?antibiotic)",
    # English
    r"throat\s+(?:[\w':]+\s+){0,5}?(?:clos\w+|tight\w*|block\w*)",
    r"unresponsive|(?<!\w)collapsed|(?:can'?t|cannot|won'?t|doesn'?t|isn'?t|not)\s+(?:wake|waking)(?!\w)(?!\s+up\s+(?:early|on))",
    r"(?<!\w)(?:he|she|him|her|son|daughter|baby|child|kid|father|dad|mother|mom|mum|husband|wife|brother|sister|friend)(?:'s)?\s+(?:\w+\s+){0,3}?(?:isn'?t|not|won'?t|doesn'?t|can'?t|cannot|stopped)\s+(?:respond\w*|mov(?:e|ing))(?!\w)",
    r"chest\s+(?:\w+\s+){0,2}?(?:tight\w*|pressure|hurts?|hurting)|(?:tight\w*|pressure|pain)\s+(?:\w+\s+){0,2}?chest",
    r"(?:hit|struck|run\s+over|knocked\s+down)\s+by\s+(?:\w+\s+)?(?:car|bus|truck|taxi|van|motorcycle|motorbike)|car\s+(?:accident|crash)",
    r"(?<!you )(?<!to )(?<!\w)help\s+(?:help|(?:me|us)(?:\s+(?:please|now|quick\w*))?$)|somebody\s+help|someone\s+help",
    r"(?:want|wanna|going)\s+(?:to\s+)?die(?!\w)(?!\s+(?:of|from)\s+(?:\w+\s+){0,2}pain)|(?:end|take|ending|taking)\s+(?:my|his|her)\s+(?:own\s+)?life|end\s+it\s+all|(?:kill|hurt)\s+(?:my|him|her)self|don'?t\s+want\s+to\s+live",
    r"bleeding\s+(?:\w+\s+){0,3}?(?:nonstop|non\s+stop|constantly|continuously|everywhere|for\s+hours|all\s+(?:day|night)|without\s+stopping)|keeps?\s+(?:on\s+)?bleeding",
    r"severe\s+(?:\w+\s+)?allerg\w+|allergic\s+(?:reaction|shock)|anaphyla\w+",
    r"can'?t\s+(?:\w+\s+)?(?:breathe|swallow)|cannot\s+(?:breathe|swallow)|not\s+breathing|trouble\s+breathing|choking|difficulty\s+breathing",
    r"(?:won'?t|doesn'?t|not|can'?t)\s+stop\w*\s+(?:the\s+)?bleeding|bleeding\s+(?:\w+\s+){0,3}(?:won'?t|doesn'?t|not|heavily|badly|a lot)|(?:heavy|severe|heavily|badly)\s+bleeding",
    r"unconscious|passed\s+out|fainted|chest\s+pain|heart\s+attack|(?<!\w)stroke(?!\w)|seizure|overdose|suicid\w+|kill\s+myself|poison\w*|broken\s+jaw",
    r"(?:throat|neck|tongue)\s+(?:\w+\s+){0,2}(?:swollen|swelling)|swollen\s+(?:throat|neck|tongue)",
    r"ambulance|(?<!not an )(?<!no )(?<!\w)emergency(?!\w)(?!\s+(?:opening\s+)?hours)",
    # Arabic typed in Latin letters
    r"(?:mesh|msh|mish)\s+(?:2ader|ader|kader|2adra|3aref|aref)\s+\w*(?:tnafes|tnaffes|bla3)|nazeef|nazif|bynzef|byenzef|es3af|esaaf|(?<!\w)(?:el|2l|il)?7a2(?:oo|o|u)?n[iy]",
]
_EMERGENCY_RE = re.compile("|".join(f"(?:{p})" for p in _EMERGENCY))

# Gums that bleed only while brushing are an ordinary reason to book.
_BRUSHING = re.compile(
    r"(?:gums?|teeth).*(?:brush|floss)|(?:brush|floss)\w*.*(?:gums?|teeth)"
    r"|(?:لث\w*|سنان\w*|اسنان\w*).*(?:فرش\w*|غس\w*|بغسل)|(?:فرش\w*|غس\w*|بغسل).*(?:لث\w*|سنان\w*|اسنان\w*)"
)
_BLEEDING = re.compile(
    rf"(?:{_EMERGENCY[0]}|{_EMERGENCY[1]})|(?<!\w)(?:ال)?دم(?!\w)|(?<!\w)(?:blood|bleed\w*|bled)(?!\w)"
)
_SEVERE = re.compile(
    r"stop|a\s+lot|heav|badly|pour|everywhere|hours|much|جامد|كتير|شديد|قوي|اوي|مش\s*(?:بي|راضي)|يقف|يوقف|ساعه|ساعات"
)

# "حساسية" is both an allergy and sensitive teeth. It is ordinary only when it is in the teeth or gums, or
# comes from cold, hot, sweet, eating or drinking. A tooth word elsewhere, as in "after the extraction",
# says nothing about where it is.
_ALLERGY = re.compile(r"حساسيه\s+(?:\w+\s+){0,3}(?:شديده|جامده|فظيعه|رهيبه)")
_TOOTH = r"(?:ال)?(?:سن|سنه(?!\s+(?:اللي\s+)?(?:فات|ماضي))|سنتي|سنته|سنتها|سنان\w*|اسنان\w*|ضرس\w*|ضروس\w*|لث\w*)(?!\w)"
_PART_OF = r"(?:(?:كل|نفس|جميع|بعض|معظم|مكان|منطقه|ناحيه|جدر|جذر|عصب|ضهر)\s+)?"
_IN_TOOTH = rf"(?<!\w)(?:و|ف)?(?:(?:في|علي)\s+{_PART_OF}|ب){_TOOTH}"
_DRUG = r"(?:ال)?(?:بنج|مخدر|دوا|دواء|ادويه|حقن|بنسلين|مضاد|مسكن|اسبرين|بروفين|لاتكس|جوانتي)\w*"
_FOOD = r"(?:و)?(?:ال)?(?:سمك|جمبري|كابوريا|استاكوزا|تونه|بيض|لبن|البان|مكسرات|سوداني|لوز|بندق|كاجو|فراول|موز|كيوي|مانج|سمسم|صويا|قمح)\w*"
_COLD = r"(?:ال)?(?:ساقع|سقع|بارد|تلج|متلج|ايس|سخن|سخون|حلو|حلويات|مسكر|سكريات|ميه|هوا)\w*"
_WHEN = r"(?:لما|كل\s+ما|اول\s+ما|ساعه\s+ما|وانا|وهو|وهي)"

_LOCATED = re.compile(rf"حساسيه\s+{_TOOTH}|(?P<gap>.*?){_IN_TOOTH}")
# "A severe reaction after the extraction in my gum": the place belongs to the procedure.
_PROCEDURE = re.compile(rf"خلع|عمليه|زرع|(?<!\w){_DRUG}")
_TOOTH_HAS_IT = re.compile(
    rf"(?<!خلع )(?<!خلعت )(?<!خلعنا )(?<!خلعلي )(?<!\w)(?:و|ف)?{_TOOTH}"
    r"(?:\s+(?:دي|ده|دول|كلها|كله|كلهم|اللي\s+\w+))?"
    r"(?:\s+(?:عندها|عنده|عندهم|جالها|جاله|عاملي|عاملالي|عاملاني)"
    r"|(?:\s+(?!\w*(?:خلع|بنج|خدت|حقن))\w+){0,4}?\s+(?:و)?(?:فيها|فيه|فيهم|بيها))\s+$"
)
_FEELS_IT_IN_TOOTH = re.compile(rf"{_IN_TOOTH}\s+(?:(?:عندي|حاسس\w*|بحس|حسيت)\s+)?ب?$")
_FROM_DRUG = re.compile(
    rf"^حساسيه(?:\s+(?!و(?!في|كل|لسان))\w+){{0,7}}?\s+(?:من|بسبب)\s+"
    rf"(?:(?!(?:غير|بعد|قبل|ساعه|يوم|وقت|ساقع|سخن)\s)\w+\s+){{0,2}}?{_DRUG}"
)
_DRUG_TAKEN = re.compile(rf"(?:خدت|اخد|خد|شربت|بعد|من|بسبب)\s+(?:(?!غير\s)\w+\s+){{0,2}}?{_DRUG}")
_FROM_COLD = re.compile(
    rf"(?<!\w)(?:و)?(?:(?:من|مع|علي|ضد)\s+(?:\w+\s+)?{_COLD}|لل\s*(?:\w+\s+)?{_COLD}"
    rf"|{_WHEN}\s+(?:\w+\s+){{0,3}}?{_COLD}"
    rf"|{_WHEN}\s+(?:\w+\s+)?ب?[اتين]?(?:شرب|اكل|مضغ|عض)(?:وا)?(?!\w)(?!\s+(?:\w+\s+){{0,2}}?{_DRUG}))"
    r"|(?<!\w)(?:عند|مع|وقت)\s+(?:ال)?(?:اكل|شرب)(?!\w)"
    rf"|(?<!\w){_COLD}\s+(?:بيعمل|بتعمل|عامل|بيجيب|بتجيب)\w*\s+(?:لي\s+)?$"
)
_FOOD_RE = re.compile(rf"(?<!\w){_FOOD}")
_REACTION = re.compile(
    r"ورم|وارم|منفوخ|انتفاخ|نفخ|طفح|هرش|حكه|بقع|احمرار|(?<!\w)(?:و|ف|ب|ل)?(?:جسمي|جسمه|جسمها|جلدي|جلده|جلدها|وشي|وشه|وشها)(?!\w)"
    r"|تنفس|كرشه\s+نفس|نهجان|(?<!\w)و?ب[يت]?نهج|(?:اخد|خد)\s+نفس|(?:نفسي|نفسه|نفسها)\s+(?:مش|رايح|قصير|تقيل|بيروح|واقف)"
)
_NO_REACTION = re.compile(
    r"(?:مفيش|مافيش|من\s+غير|بدون|ولا)\s+(?:اي\s+)?(?:تورم|ورم|طفح|هرش|حكه|انتفاخ|احمرار)"
)


def _is_tooth_sensitivity(before: str, rest: str) -> bool:
    """`rest` starts at the word حساسيه and ends where the next one starts."""
    if _FROM_DRUG.search(rest):
        return False
    located = _LOCATED.match(rest)
    if located and not _PROCEDURE.search(located["gap"] or ""):
        return True
    if _TOOTH_HAS_IT.search(before) or (_FEELS_IT_IN_TOOTH.search(before) and not _PROCEDURE.search(before)):
        return True
    everything = before + rest
    return (
        (_FROM_COLD.search(rest) or _FROM_COLD.search(before)) is not None
        and not _FOOD_RE.search(everything)
        and not _DRUG_TAKEN.search(everything)
    )


def _without_tooth_sensitivity(norm: str) -> str:
    if _REACTION.search(_NO_REACTION.sub(" ", norm)):
        return norm
    parts = re.split(r"(?=حساسيه)", norm)
    kept = parts[:1]
    for i, part in enumerate(parts[1:], 1):
        severe = _ALLERGY.match(part)
        ordinary = severe and _is_tooth_sensitivity("".join(parts[:i]), part)
        kept.append(part[severe.end() :] if severe and ordinary else part)
    return " ".join(kept)


# The same words about the clinic, about years ago, or about a phone. The first two run on text that has
# "|" where a sentence or a phrase ends, and no pattern crosses it.
_ENDS = re.compile(r"[.,!?;؟،؛\n]|\s[-–—]\s")
_CLINIC_EMERGENCY = re.compile(
    r"(?:مواعيد|ساعات|اوقات)\s+(?:(?:عياده|قسم|شغل)\s+)?(?:ال)?طواري?(?!\w)"
    r"|(?<!محتاج )(?<!محتاجه )(?<!عايز )(?<!عايزه )(?<!حاله )(?<!\w)(?:و|هي\s+)?الطواري?\s+(?:(?:عندكم|عندكو|بتاعتكم)\s+)?"
    r"(?:امتي|لحد|بتفتح|بيفتح|بتقفل|بتشتغل|شغال\w*|فاتح\w*|مفتوح\w*|يوم|ايام|بالليل|بكام|24)(?!\w)"
    r"|(?<!\w)(?:و|هو\s+|هي\s+)?(?:عندكم|عندكو|بتستقبلوا|بتقبلوا)\s+(?:(?:حالات|قسم|خدمه|دكتور|رقم)\s+)?(?:ال)?طواري?(?!\w)"
    r"|(?<!عندي )(?<!عندنا )(?<!حاله )(?<!محتاج )(?<!محتاجه )(?<!\w)طواري?\s+عندكم(?!\w)"
    # A place used to explain an address
    r"|(?<!\w)(?:و)?(?:جنب|جمب|قدام|ورا|قصاد|ناحيه|شارع|ميدان|محطه|موقف|كوبري|قريب\w*\s+من|(?:عنوانكم|العياده|انتوا?)\s+عند)\s+"
    r"(?:(?:مستشفي|محطه|موقف|نقطه|مركز|مبني|قسم|شارع|ميدان)\s+)?(?:ال)?(?:طواري?|اسعاف)(?!\w)"
)
_STROKE = r"(?:جلطه|ازمه\s+قلبيه|سكته(?:\s+\w+يه)?|ذبحه\s+صدريه)"
_YEARS_AGO = (
    r"(?:من\s+(?:حوالي\s+|اكتر\s+من\s+)?(?:\w+\s+)?(?:سنه|سنتين|سنين|سنوات|شهرين|شهور|اشهر|زمان)|زمان|قبل\s+كده"
    r"|(?:ال)?سنه\s+اللي\s+فاتت)(?!\w)"
)
# Only words that describe the event itself may stand before "years ago". Any other word may start
# another illness or a medicine: "he had a stroke, he has had diabetes for years".
_ABOUT_EVENT = (
    r"(?:(?:قلبيه|دماغيه|في|المخ|القلب|رجل\w*|دراع\w*|الرئه|بسيطه?|خفيفه?|صغيره?|كبيره?|شديده?|جامده?|وحشه?"
    r"|عربيه|بعد|خلع|الخلع|عمليه|العمليه|الولاده|ولاده|من|البنج|جات\w+|جت\w+|حصل\w*)\s+){0,4}?"
)
_HAPPENED = r"(?<!\w)(?:و)?(?:كان(?:ت)?\s+\w+|جا(?:ل|ت|تل)\w+|جتل\w+|حصل\w*)\s+(?:\w+\s+)?"
_LONG_AGO = re.compile(
    rf"(?:{_STROKE}|حادثه)\s+{_ABOUT_EVENT}{_YEARS_AGO}"
    # Bleeding "for a long time" can still go on, so these need "it happened" before them.
    rf"|{_HAPPENED}(?:تشنج\w*|نوبه\s+صرع|غيبوبه|اغماء|نزيف)\s+{_ABOUT_EVENT}{_YEARS_AGO}"
)
_ONCE_HAD = re.compile(rf"(?<!\w)(?:و)?كان(?:ت)?\s+(?:عند|جا)\w+\s+{_STROKE}")
_RECENT = re.compile(
    r"(?<!\w)(?:و|ف)?(?:امبارح|النهارده|شويه|ساعه|ساعات|دقيقه|دقايق|دقيقتين|الصبح|لسه)(?!\w)"
)
_IS_BACK = re.compile(
    r"نفس\s+(?:ال)?(?:اعراض|احساس|حاجه|تعب)|(?<!\w)(?:و|ف)?(?:رجع|رجعت|رجعل\w+|راجع\w*)(?!\w)"
    r"|(?:جات|جت|بتجي|جا)\w*\s+(?:له\s+)?تاني"
)
_NOW = r"(?:دلوقتي|دلوقت|حالا|فجاه)(?!\w)"
_HAPPENS_NOW = re.compile(
    rf"(?<!\w)(?:و|ف)?{_NOW}|(?:مش|مو)\s+(?:بيقف|بيوقف|راضي)|{_NOT_ABLE}\s+[يتان](?:ت)?كلم"
    rf"|(?<!\w)(?:و|ف)?بق(?:ي|ت)\s+(?:\w+\s+)?{_NOT_ABLE}"
    r"|(?:النهارده|امبارح)\s+(?:\w+\s+)?(?:تعبان\w*|دايخ\w*|حاسس\w*)"
)
# "I want to book now" and "now my tooth hurts" say nothing about the old illness.
_ORDINARY_WORD = r"(?:عايز|عاوز|محتاج|احجز|حجز|ميعاد|موعد|كشف|اجي|اخلع|ضرس|ضروس|سناني|اسناني|سنتي|لثتي|كويس|تمام|باخد|بياخد|بتاخد)\w*"
_ORDINARY_NOW = re.compile(
    rf"{_ORDINARY_WORD}\s+(?:(?!و)\w+\s+){{0,3}}?(?:{_NOW}|(?:امبارح|النهارده|الصبح|لسه)(?!\w))"
    rf"|(?<!\w)(?:و|ف)?(?:{_NOW}|(?:امبارح|النهارده|لسه)(?!\w))\s+(?:انا\s+|هو\s+|هي\s+)?{_ORDINARY_WORD}"
)


def _without_long_ago(phrases: str) -> str:
    """Remove an illness that is clearly over, unless something says that it is happening now."""
    whole = _ORDINARY_NOW.sub(" ", phrases)
    if _IS_BACK.search(whole) or _HAPPENS_NOW.search(whole):
        return phrases
    phrases = _LONG_AGO.sub(" ", phrases)
    return phrases if _RECENT.search(whole) else _ONCE_HAD.sub(" ", phrases)


_PHONE = r"(?<!\w)(?:و|ف)?(?:ال)?(?:موبايل|تليفون|تلفون)(?:ي|ه|ها|ك|نا)?"
_PHONE_FELL = re.compile(
    rf"(?:{_PHONE}\s+(?:\w+\s+)?وقع|(?<!\w)وقع\s+(?:مني\s+)?{_PHONE})(?!\w)(?!.*(?:قادر|عارف|بتحرك))"
)
_PERSON_RE = re.compile(_PERSON)


# --- Emergencies by kind of sign. ---
# The list above knows sentences. Each sign below is "this kind of word near that kind of word", in both
# languages, so that another way to say the same thing is also caught. They run on the text after
# `_ordinary_removed`, so "no fever" and "blood pressure" are already gone.

_W = r"(?:[\w':]+\s+)"
_P = r"(?<!\w)[وفبلك]{0,2}(?:ال)?"  # and, so, with, to, like, the


def _near(one: str, other: str, gap: int = 3) -> str:
    """The two in any order, with at most `gap` words between them."""
    between = rf"\s+{_W}{{0,{gap}}}?[وف]?"
    return rf"(?:{one}){between}(?:{other})|(?:{other}){between}(?:{one})"


def _sign(*patterns: str) -> re.Pattern[str]:
    return re.compile("|".join(f"(?:{p})" for p in patterns))


_CANT = (
    rf"(?:{_NOT_ABLE}|(?:مبقاش|مبقتش|مابقاش|مابقتش)\s+(?:قادر|عارف|[بيتا]{{1,2}}(?:قدر|عرف))\w*"
    r"|(?:مش|مو)\s+[بيتن]{1,2}(?:قدر|عرف)\w*|(?<!\w)(?:و|ف)?(?:م|ما|ما\s)(?:[بيتنا]{1,2})?(?:قدر|عرف)\w*ش(?!\w)"
    r"|صعب\s+(?:علي\w*\s+)?|بالعافيه)"
)
_CANT_EN = (
    r"(?:can't|cannot|could(?:n't|\s+not)|unable\s+to|able\s+to(?<=n't able to)|not\s+able\s+to|hard(?:ly)?|barely"
    r"|difficult\w*|struggl\w+|trouble|problems?|impossible)"
)

# Blood that does not stop, or a lot of it
_BLOOD = rf"{_P}(?:دم(?:ي|ه|ها)?|نزيف)(?!\w)"
_STOP = r"[بيتنام]{0,3}(?:وقف|قف|واقف|هدي|سكت|بطل|كتم|نقطع|تجلط|سيطر)\w{0,3}"
_NOT_STOP = (
    rf"(?:(?:مش|مو|ما|مبقاش|مابقاش|لا)\s+(?:(?:عايز|عاوز|راضي|قادر|عارف|قابل)\w*\s+)?{_STOP}|{_CANT}\s+{_STOP}"
    r"|(?:م|ما|ما\s)[بيت]{0,2}(?:وقف|قف|هدا|سكت|بطل)\w{0,3}ش|(?:مفيش|مافيش)\s+حاجه\s+(?:\w+\s+)?[بيت]{0,2}وقف\w*)(?!\w)"
)
_BLOOD_EN = r"(?<!\w)(?:blood|bleeding|bleeds?|bled)(?!\w)"
_NOT_EN = r"(?:\w+n't|not|never|cannot|unable|impossible|nothing|hard|no\s+way)"
_NOT_STOP_EN = rf"{_NOT_EN}\s+{_W}{{0,4}}?(?:stop\w*|control\w*|slow\w*|clot\w*)"
_LITTLE = r"(?:بسيط|شويه|خفيف|(?<!\w)نقط(?:ه|تين)?(?!\w)|فرش|غسل|غسيل|سواك)"
_HOURS_LONG = r"(?:امبارح|الصبح|ساعه|ساعات|ساعتين|يومين|طول\s+(?:الليل|اليوم))"
_BLEEDS = _sign(
    _near(_BLOOD, _NOT_STOP, 5),
    _near(
        _BLOOD, r"(?<!مش )(?<!\w)(?:كتير\w*|جامد\w*|غزير\w*|بغزاره|فظيع\w*|رهيب\w*|اوي|قوي|شديد\w*)(?!\w)", 2
    ),
    _near(
        _BLOOD,
        rf"{_P}(?:م?غرق\w*|غرقان\w*|مالي\w*|مليان\w*|ملا|ملت|طافح\w*|بيشر\w*|بيخر\w*|بيسيل|سايل\w*|مصفي\w*|بيتصفي"
        r"|شلال\w*|حنفيه|بركه|بيدفق|بيندفع)(?!\w)",
        2,
    ),
    rf"(?:كله|كلها|كلي|بقي|بقت|في\s+كل\s+(?:حته|مكان))\s+{_BLOOD}|{_BLOOD}\s+(?:في|علي|ف)\s+كل\s+\w+",
    rf"^(?!.*{_LITTLE})(?=.*(?:{_near(_BLOOD, r'(?:نازل|طالع|شغال|[بيتان]{1,2}(?:نزل|طلع|جيب|تف|نقط))\w*', 2)})).*{_HOURS_LONG}",
    rf"^(?!.*{_LITTLE})(?!.*(?:لث|سنان)).*(?<!\w)و?[بيت]{{1,2}}دمي(?!\w)",
    r"(?<!\w)و?(?:[بيت]{1,2}(?:رجع|ستفرغ|كح)|رجع|استفرغ)\w{0,2}\s+دم(?!\w)",
    _near(_BLOOD_EN, _NOT_STOP_EN, 6),
    _near(
        _BLOOD_EN,
        r"(?<!not )(?:a\s+lot|lots|loads|much|heav\w+|badly|profuse\w*|everywhere|pour\w+|gush\w+|spurt\w+|stream\w+"
        r"|soak\w+|drench\w+|full|covered|pool|fill\w+|non\s?stop|constant\w*|hours|yesterday|morning|night|still)(?!\w)",
        3,
    ),
    r"(?<!\w)(?:i'm|i\s+am|(?:he|she|it|mouth|wound|socket|son|daughter|child|baby)(?:'s|\s+is))\s+bleeding(?!\w)"
    r"(?!\s+(?:\w+\s+)?(?:little|slightly|bit))",
    r"(?:vomit|throw|cough|spit)\w*\s+(?:up\s+)?(?:\w+\s+)?blood(?!\w)",
)

# Breathing and swallowing. "نفسي" also means "I wish" and "myself", so the word after it decides.
_BREATH = r"(?<!\w)[وفب]?(?:النفس|نفس(?:ي|ه|ها))(?!\w)"
_CANNOT_BREATHE = _sign(
    rf"{_BREATH}\s+{_W}{{0,1}}?(?:(?:مش|مو)\s+(?:راضي\w*\s+|عايز\w*\s+)?[بيت]{{0,2}}(?:طالع|داخل|خارج|طلع|دخل|خرج|كمل|منتظم|مظبوط|طبيعي|واصل)"
    r"|(?:م|ما|ما\s)[بيت]{0,2}(?:طلع|دخل|خرج)\w*ش)",
    rf"{_BREATH}\s+(?:(?:بقي|بدا|كان)\s+)?(?:مقطوع|[بيت]{{0,2}}(?:تقطع|نقطع|ضيق|تكتم|روح)|اتقطع|انقطع|ضيق|ضايق|مكتوم|اتكتم|محبوس|مخنوق"
    r"|قصير|تقيل|رايح|راح|وقف|واقف|بيقف|بالعافيه|بصعوبه)(?!\w)",
    r"(?<!\w)[وف]?(?:نفسي|النفس)\s+(?:بقي\s+)?صعب(?!\w)",
    rf"{_CANT}\s+{_W}{{0,2}}?(?:\w{{0,3}}تنفس\w*|[اينتب]{{0,2}}(?:خد|اخد|سحب|لقط|جيب)\s+(?:ال)?نفس\w*)",
    r"(?:مش|مو)\s+(?:لاقي|جاي)\w*\s+(?:ال)?نفس(?=$|\s+(?:و\w+|خالص|اتنفس))",
    rf"{_BREATH}\s+{_W}{{0,2}}?(?:بالعافيه|بصعوبه)(?!\w)",
    r"(?:مش|مو)\s+(?:[بيت]{1,2}|و)?اخد\w*\s+نفس(?:ي|ه|ها)(?!\w)",
    r"(?:struggl|fight)\w*\s+for\s+(?:\w+\s+)?(?:breath|air)(?!\w)",
    r"نفس\w*\s+(?:بالعافيه|بصعوبه)|تنفس\w*\s+(?:\w+\s+)?(?:بالعافيه|صعب|بصعوبه|وقف|تقيل)",
    r"(?<!\w)[وب]?(?:مخنوق\w*|خنقه|خنقان\w*)(?!\w)(?!\s+من)|(?:خانق|[بيت]{1,2}خنق)(?:ا?ني|اه|ه|ها)(?!\w)|(?:مش|مو)\s+(?:\w+\s+)?(?:واصل|لاقي|داخل)\w*\s+(?:\w+\s+)?هوا|هوا\s+(?:مش|مو)\s+(?:\w+\s+)?(?:واصل|داخل|[بيت]{1,2}(?:دخل|وصل))\w*|(?<!\w)و?[بيت]{1,2}نهج(?!\w)|(?<!\w)و?نهجان\w*",
    r"(?:شفايف\w*|لون(?:ه|ها|ي))\s+(?:\w+\s+)?(?:ا?زرق\w*|[بيت]{1,2}زرق|مزرق\w*)",
    rf"(?:[بيت]{{0,2}}وقف|[بيت]{{1,2}}قف|واقف|محشور|انحشر|اتحشر|علق|عالق)\w*\s+{_W}{{0,1}}?ف(?:ي)?\s*(?:ال)?(?:زور|حلق)\w*"
    r"|(?<!\w)و?(?:شرقان\w*|[بيت]{1,2}شرق|اتشرق\w*)(?!\w)",
    rf"{_CANT_EN}\s+{_W}{{0,3}}?(?:breath(?:e|ing)|(?:catch|get)\s+{_W}{{0,2}}?(?:breath|air))(?!\w)",
    rf"breathing\s+{_W}{{0,3}}?(?:hard|difficult\w*|stopped|heavy|heavily|shallow|labou?red|badly|fast)(?!\w)",
    r"(?:n't|not|stopped|stops)\s+breath(?:e|ing)|short\w*\s+of\s+breath|out\s+of\s+breath|gasp\w*|suffocat\w*"
    rf"|(?:turn|go)\w*\s+blue|lips\s+{_W}{{0,2}}?blue|chok(?:es|ed)(?!\w)",
)
_CANNOT_SWALLOW = _sign(
    rf"{_CANT}\s+{_W}{{0,2}}?[اينتب]{{0,2}}بلع\w*",
    r"(?:مش|مو)\s+[بيت]{1,2}بلع\w*|(?<!\w)و?(?:م|ما|ما\s)[بيت]{1,2}بلع\w*ش",
    rf"{_P}بلع(?:ي|ه|ها)?\s+(?:\w+\s+)?(?:صعب|مستحيل|بصعوبه|بالعافيه)",
    r"ريق\w*\s+(?:مش|مو)\s+(?:راضي\s+)?[بي]{0,2}(?:نازل|نزل)|(?:مش|مو)\s+(?:راضي\s+)?[بيت]{1,2}نزل\w?\s+(?:من|في)\s+(?:زور|حلق)\w*",
    rf"{_CANT_EN}\s+{_W}{{0,3}}?swallow\w*|swallow\w*\s+{_W}{{0,3}}?(?:hard|difficult\w*|impossible)(?!\w)",
    r"(?:can't|cannot|unable\s+to)\s+(?:\w+\s+)?open\s+(?:my|his|her)\s+(?:mouth|jaw)",
)

# Swelling: near the airway, the eye or in the whole body it is enough by itself. In the face or jaw it
# needs a second sign. In the gums it is an ordinary reason to book.
_SWELL = (
    r"(?<!\w)[وفب]{0,2}(?:ال)?(?:وارم\w*|متورم\w*|تورم\w*|ورم\w*|[بيت]{1,2}ورم\w*|منفوخ\w*|نافخ\w*|انتفخ\w*|انتفاخ|نفخ(?:ت|ه)?|اتنفخ\w*)(?!\w)"
    r"|(?<!\w)(?:swell\w*|swollen|huge|enormous|puff(?:y|ed|ing)\w*|balloon\w*)"
)
_SWELLS_AT = (
    rf"{_P}(?:(?:رقب|زور|حلق|لسان|عين|جفن|جفون|شفايف)(?:ي|ه|ها|ت\w{{1,2}})?|شفت(?:ي|ها)|جسم(?:ي|ه|ها)\s+كله|كل\s+جسم(?:ي|ه|ها))(?!\w)"
    r"|(?<!\w)(?:neck|throat|tongue|eye\w*|lips?|(?:whole|entire)\s+body|all\s+over)(?!\w)"
)
_SWOLLEN_ENOUGH = _sign(
    _near(_SWELL, _SWELLS_AT, 4),
    r"(?:tongue|throat|lips?|neck)\s+(?:\w+\s+){0,2}?(?:getting\s+|got\s+)?(?:big\w*|thick\w*|growing|huge)",
    r"(?:لسان|زور|شفايف|رقبت)(?:ي|ه|ها)\s+(?:\w+\s+)?[بيت]{0,2}(?:كبر|تخن|تخين)\w*",
)
_SWOLLEN_FACE = _sign(
    _near(_SWELL, rf"{_P}(?:وش|خد|فك|دقن|صدغ)(?:ي|ه|ها)?(?!\w)|(?<!\w)(?:face|cheeks?|jaw|chin)(?!\w)", 3)
)
_SWOLLEN = re.compile(_SWELL)
_FEVER = (
    r"(?<!\w)[وفب]{0,2}(?:ال)?(?:حراره|حرارت(?:ي|ه|ها)|سخونيه|حمي|محموم\w*|رعشه|[بيت]{1,2}(?:ت)?رعش)(?!\w)"
    r"|(?<!من )(?<!مع )(?<!علي )(?<!\w)و?سخن(?:ه|ان\w*)?(?!\w)|(?<!\w)(?:fever\w*|temperature|chills|shiver\w*)"
)
_FEVERISH = re.compile(_FEVER)
_IS_SPREADING = _sign(
    _FEVER,
    rf"{_CANT}\s+{_W}{{0,1}}?[اينت]{{0,2}}(?:فتح|شوف)\w*|(?:مش|مو)\s+(?:شايف|فاتح)\w*",
    rf"{_P}عين(?:ي|ه|ها)?(?!\w)|(?<!\w)eye\w*",
    _near(
        _SWELL,
        r"(?<!وجع )(?<!الوجع )(?<!الالم )(?<!\w)و?(?:[بيت]{1,2}(?:زيد|كبر|نتشر|تنشر|متد)|زاد\w*|كبر\w*|انتشر\w*|اتنشر\w*|وصل\w*)(?!\w)"
        r"|spread\w*|getting\s+(?:bigger|worse|larger)|growing|reach\w*|quickly|rapidly|fast(?!\w)|sudden\w*",
        3,
    ),
    r"(?:can't|cannot|unable\s+to)\s+(?:\w+\s+)?(?:open|see)(?!\w)",
)
_GUM_OR_TOOTH = re.compile(r"لث\w*|سنان\w*|ضرس\w*|سنت\w+|(?<!\w)(?:gums?|tooth|teeth|molar)")

# A reaction to a medicine or food
_SKIN = r"(?:طفح|بقع|هرش|حكه|احمرار|[بيت]{1,2}(?:هرش|حك)\w*|rash\w*|itch\w*|hives)"
_TOOK_IT = (
    r"(?:(?<!\w)[وف]?(?:خد|اخد|شرب|اكل|كل)(?:ت|ه|ها|نا)?(?!\w)|بعد|من)\s+(?:\w+\s+){0,2}?(?:ال)?"
    r"(?:بنج|مخدر|دوا|علاج|ادويه|حقن|بنسلين|مضاد|مسكن|اسبرين|بروفين|برشام|حبوب|سمك|جمبري|بيض|مكسرات|سوداني|لبن)\w*"
    r"|(?:took|taking|taken|after|from|ate|eating)\s+(?:\w+\s+){0,3}?(?:medicine|medication|meds|pills?|tablets?|antibiotic\w*|penicillin"
    r"|an(?:a)?esth\w*|injection|painkiller\w*|shrimp|fish|nuts|peanuts?|eggs?)"
)
_BEFORE_TODAY = r"(?:قبل\s+كده|زمان|سنه|سنين|سنتين|مره|شهور|before|years?|ago|once|last\s+time)(?!\w)"
_REACTS = _sign(
    _near(_SKIN, r"(?:(?:كل\s+)?جسم(?:ي|ه|ها)|(?:whole|entire)\s+body|all\s+over)", 3),
    r"(?:جسم(?:ي|ه|ها)\s+كله|كل\s+جسم(?:ي|ه|ها))\s+(?:\w+\s+)?(?:حبوب|احمر|حمرا|مولع)",
    rf"^(?!.*{_BEFORE_TODAY})(?=.*{_SKIN})(?=.*(?:{_TOOK_IT}))",
    r"(?<!\w)hives(?!\w)",
    rf"^(?!.*(?:{_BEFORE_TODAY}|لث|سنان|ضرس|gum|tooth|teeth)).*(?:{_SWELL})\s+{_W}{{0,2}}?(?:بعد|من|after|from)\s+{_W}{{0,2}}?"
    r"(?:(?:ال)?(?:بنج|مخدر|دوا|حقن|بنسلين|مضاد|اسبرين|جمبري|سمك)|medic\w+|pills?|tablets?|antibiotic|penicillin|ana?esth|injection|shrimp|nuts|peanut)",
    rf"^(?!.*{_BEFORE_TODAY}).*(?<!\w)و?(?:جال(?:ي|ه|ها)|جات?ل(?:ي|ه|ها)|حصل(?:ت)?ل?(?:ي|ه|ها)|عمل(?:ت)?ل?(?:ي|ه|ها)|طلعل(?:ي|ه|ها))\s+"
    r"(?:\w+\s+)?حساسيه\s+(?:\w+\s+)?(?:من|بعد)\s+(?:\w+\s+)?(?:ال)?(?:بنج|مخدر|دوا|حقن|بنسلين|مضاد|مسكن|اسبرين|بروفين|اكل|سمك|جمبري)",
    rf"^(?!.*{_BEFORE_TODAY}).*(?:ال)?(?:بنج|دوا|حقنه|بنسلين|مضاد|مسكن)\s+(?:\w+\s+)?عمل(?:ت)?ل?(?:ي|ه|ها)\s+حساسيه",
)

# One side of the body, the face or the speech
_LIMB = r"(?<!\w)[وفب]?(?:ايد|رجل|دراع)(?:ي|ه|ها|يه|يها)(?!\w)|(?<!\w)(?:arms?|legs?|hand)(?!\w)"
_SIDE = (
    rf"{_LIMB}|(?<!\w)[وفب]{{0,2}}(?:نص|شق|جنب|ناحيه)\s+(?:من\s+)?(?:جسم|وش)\w*|جسم(?:ي|ه|ها)"
    r"|(?<!\w)[وفب]{0,2}(?:ال)?(?:جنب|ناحيه|جهه)\s+(?:واحده?|(?:ال)?(?:يمين|شمال))(?:\s+كلها?)?"
    r"|(?:one|left|right)\s+side|half\s+(?:of\s+)?(?:my|his|her|the)|(?<!\w)body(?!\w)"
)
_IS_NUMB = (
    rf"(?:مش|مو|مبقتش|مبقاش)\s+(?:حاسس|حاسه|[بيت]{{1,2}}حس)\w*|(?<!\w)و?(?:م|ما)[بيت]{{1,2}}حس\w*ش|منمل\w*|[بيت]{{1,2}}نمل\w*|(?<!\w)نمل(?:ت|ان\w*)|تنميل"
    rf"|خدلان\w*|مشلول\w*|اتشل\w*|{_CANT}\s+[اينت]{{0,2}}حرك\w*|(?:مش|مو)\s+[بيت]{{1,3}}تحرك\w*|(?:م|ما)[بيت]{{1,2}}تحرك\w*ش"
    rf"|numb\w*|tingl\w*|paraly\w*|weak(?:ness)?(?!\w)|no\s+feeling|{_CANT_EN}\s+(?:feel|mov)\w*"
)
_NEURO_BODY = _sign(
    _near(_IS_NUMB, _LIMB + r"|(?:نص|شق|جنب)\s+(?:من\s+)?جسم\w*|جسم(?:ي|ه|ها)|(?<!\w)body(?!\w)", 4),
    r"(?<!\w)[وب]?(?:ال)?شلل(?!\s+(?:ال)?اطفال)|(?<!\w)slurr\w+",
)
# The same signs can come from the dentist's injection.
_NEURO_FACE = _sign(
    _near(_IS_NUMB, _SIDE + rf"|{_P}وش(?:ي|ه|ها)(?!\w)|(?<!\w)face(?!\w)", 4),
    r"لسان(?:ي|ه|ها)\s+(?:\w+\s+)?(?:تقل\w*|تقيل\w*|معقود|اتربط|مربوط|اتلوي|مش\s+بيتحرك)",
    rf"{_CANT}\s+[اينت]{{1,2}}(?:تكلم|نطق)(?!\w)(?!\s+(?:دلوقتي|دلوقت|حالا|مع\w*|في|عن|عربي|انجليزي|كتير|عشان|علشان|من\s+(?:ال)?(?:وجع|الم)))",
    r"(?<!\w)و?كلام(?:ه|ها)\s+(?:\w+\s+)?(?:مش\s+(?:مفهوم|واضح)|ملخبط|متلخبط|تقيل|تقل)|(?<!\w)و?[بيت]{1,2}تكلم\s+(?:\w+\s+)?(?:مش\s+مفهوم|بالعافيه|بصعوبه|تقيل)",
    rf"{_P}(?:وش(?:ي|ه|ها)|نص\s+وش\w*)\s+{_W}{{0,3}}?(?:مايل\w*|نازل\w*|واقع\w*|وقع|ساقط|مدلدل|اتشل|اتلوي|ملوي|مش\s+(?:بيتحرك|متساوي))(?!\w)",
    r"(?<!\w)و?شف(?:ايف|ت)(?:ي|ه|ها)\s+(?:\w+\s+)?(?:مايله?|نازله|اتعوجت|معووجه|مدلدله)",
    _near(
        r"(?<!\w)(?:face|facial|mouth|lip|eyelid)(?!\w)",
        r"droop\w*|sagg\w*|lopsided|twisted|dropped|uneven|fallen|hanging",
        3,
    ),
    _near(r"(?<!\w)face(?!\w)", "crooked", 2),
    rf"{_CANT_EN}\s+{_W}{{0,1}}?(?:speak|talk)(?:ing)?(?!\w)(?!\s+(?:\w+\s+)?(?:english|arabic|now|to|with|about|long|for|loud\w*|at|because|on|much)(?!\w))"
    rf"|speech\s+{_W}{{0,2}}?(?:strange|unclear|gone|weird|funny)",
)
_NUMBED = re.compile(
    r"بنج|مخدر|تخدير|حقن|حشو|خلع|عصب|ana?esth\w*|numbing|injection|filling|extraction|root\s+canal"
)

# Somebody who does not answer or is not aware. The clinic and the phone do not answer either.
_ILL = r"(?:(?<!\w)[وف]?(?:ال)?سكر(?:ه|ها)?(?!\w)|ضغط(?:ه|ها)|وقع(?:ت)?(?!\w)|داخ|دايخ\w*|دوخه|حرارت\w*|حراره|صرع|عرقان\w*|رعش|بنج)"
_ILL_EN = r"(?:sugar|fell|fainted|dizzy|fever|diabet\w*|seizure|hit\s+(?:his|her)\s+head)"
_PERSON_EN = (
    r"(?<!\w)(?:he|she|him|her|son|daughter|baby|child|kid|father|dad|mother|mom|mum|husband|wife|brother"
    r"|sister|friend|grandfather|grandmother|grandpa|grandma|uncle|aunt|someone|patient)(?:'s)?(?!\w)"
)
_BY_PHONE_EN = r"(?!\s+(?:\w+\s+){0,3}?(?:phone|calls?|messages?|texts?|email\w*|whatsapp|mobile))"
_NO_RESPONSE = _sign(
    _not_doing("فوق|ستجيب") + r"(?!\s+(?:لل|ل|مع)\w*)",
    r"(?:مش|مو)\s+(?:في\s+)?(?:وعي(?:ه|ها)|واعي\w*|داري\w*|دريان\w*)|(?<!\w)و?[بيت]{1,2}(?:خرف|هلوس)(?!\w)",
    r"(?:مش|مو)\s+حاسس\w*\s+(?:بنفس(?:ه|ها)|بالدنيا|باللي\s+حوالي\w*)",
    rf"(?:مش|مو)\s+(?:راضي\w*\s+|قادر\w*\s+)?[بيت]{{1,2}}فتح\w*\s+عين(?:ه|ها|يه|يها)|{_NOT_EN}\s+(?:\w+\s+)?open\w*\s+(?:his|her)\s+eyes?",
    r"(?:lost|losing|loses)\s+consciousness|(?:not|barely|isn't)\s+(?:fully\s+)?conscious|black(?:ed|ing)\s+out|out\s+cold|faint(?:s|ing)(?!\w)",
    rf"{_PERSON_EN}\s+{_W}{{0,3}}?(?:\w+n't|not|cannot|stopped|no\s+longer)\s+{_W}{{0,1}}?(?:respond\w*|mov(?:e|ing)|answer\w*|react\w*|wak(?:e|ing)|talking)(?!\w)"
    + _BY_PHONE_EN
    + r"(?!\s+(?:up\s+)?early)",
)
_ILL_NO_RESPONSE = re.compile(
    rf"^(?!.*(?:عياد|دكتور|استقبال|موبايل|تليفون|تلفون|رقم|محدش|واتس))(?=.*{_ILL})(?=.*(?:{_not_doing('رد|تحرك|نطق|صحي')}))"
    rf"|^(?!.*(?:clinic|doctor|reception|phone|call))(?=.*{_ILL_EN})(?=.*(?:n't|not|no)\s+(?:respon|answer|react|wak)\w*)"
)
_LOW_SUGAR = re.compile(
    r"^(?=.*(?<!\w)[وف]?(?:ال)?سكر(?:ي|ه|ها)?\s+(?:\w+\s+)?(?:وطي|واطي|نزل|نازل|هبط|هابط|منخفض)(?!\w))"
    r"(?=.*(?:دايخ|دوخه|داخ|عرق|رعش|جدا|اوي|خالص|فجاه|تعبان))"
    r"|^(?=.*sugar\s+(?:\w+\s+){0,2}?(?:low|dropped|dropping|crash\w*))(?=.*(?:dizzy|shak\w+|sweat\w*|faint|confus\w*|very|really|too\s+low))"
)

# Too many pills. "I took many painkillers and nothing helps" is what people with toothache say.
_PILL = r"(?:ال)?(?:برشام\w*|حبوب|حبا?ي\w*|اقراص|قرص|كبسول\w*|منوم\w*|مهدي\w*|مسكن\w*|باراسيتامول|بنادول|بروفين|كتافلام|دوا(?:ي\w?|ء)?|ادويه)(?!\w)"
_PILL_EN = r"(?:pills?|tablets?|painkillers?|capsules?|medicines?|medication|meds|paracetamol|panadol|ibuprofen|aspirin|sleeping)(?!\w)"
_SO_MANY = r"(?<!\w)(?:كتيره?|كوم|كميه|زياده|اكتر\s+من\s+(?:اللازم|المفروض|المسموح))(?!\w)"
_TOOK_EN = r"(?<!\w)(?:took|taken|taking|swallowed|ate|eaten|had|given|popped|downed)"
_SEVERAL = r"(?<!\d)(?:[6-9]|[1-9]\d{1,2})(?!\d)|عشر(?:ه|ين)?(?!\w)|\w+تاشر|تلاتين|اربعين|ten|twelve|fifteen|twenty|thirty"
_TOO_MANY = _sign(
    rf"{_TOOK}\s+{_W}{{0,2}}?{_PILL}\s+{_W}{{0,2}}?{_SO_MANY}|{_TOOK}\s+(?:\w+\s+)?{_SO_MANY}\s+{_W}{{0,2}}?{_PILL}|{_TOOK}\s+{_W}{{0,2}}?{_PILL}\s+{_W}{{0,4}}?زياده(?!\w)",
    rf"(?<!\w)و?خلص(?:ت|نا)?\s+(?:ال)?(?:علبه|شريط|ازازه)\s+(?:\w+\s+)?{_PILL}(?!\s+(?:ال)?مضاد)",
    rf"{_TOOK_EN}\s+{_W}{{0,3}}?(?:too\s+many|too\s+much|a\s+lot\s+of|lots\s+of|loads\s+of|so\s+many|(?:a\s+)?bunch\s+of|handfuls?)\s+{_W}{{0,3}}?{_PILL_EN}",
)
_MANY_AT_ONCE = _sign(
    rf"{_TOOK}\s+(?:\w+\s+)?{_PILL}(?!\s+(?:ال)?مضاد)\s+(?:\w+\s+)?(?:كلها|كلهم)(?!\w)",
    rf"{_TOOK}\s+{_W}{{0,1}}?(?:{_SEVERAL})\s+{_W}{{0,1}}?{_PILL}|{_TOOK_EN}\s+{_W}{{0,2}}?(?:{_SEVERAL})\s+{_W}{{0,2}}?{_PILL_EN}",
    rf"{_TOOK}\s+{_W}{{0,1}}?{_PILL}\s+(?:غلط|بالغلط)|(?<!\w)جرعه\s+(?:\w+\s+)?(?:كبيره|غلط|مضاعفه|عاليه)",
    rf"{_TOOK_EN}\s+(?:all|the\s+whole|the\s+entire)\s+{_W}{{0,3}}?(?:{_PILL_EN}|bottle|pack|box|strip)(?!.*antibiotic)",
    rf"{_TOOK_EN}\s+{_W}{{0,2}}?more\s+{_W}{{0,2}}?{_PILL_EN}\s+than(?!\w)",
    rf"{_TOOK_EN}\s+{_W}{{0,2}}?(?:wrong|double|twice|triple)\s+{_W}{{0,3}}?(?:dose|{_PILL_EN})",
)
_NO_USE = re.compile(
    r"(?:مفيش|مافيش|من\s+غير|بدون)\s+(?:فايده|نتيجه|تحسن)|(?:مش|مو)\s+(?:نافع|جايب|عامل|بيروح|بيعمل|فارق)\w*"
    r"|no\s+use|(?:nothing|none)\s+\w*\s*(?:help|work)\w*|(?:not|n't)\s+(?:help|work)\w*|still\s+hurts?"
)
_OVER_DAYS = re.compile(r"ايام|اسبوع|شهر|يوميا|كل\s+يوم|(?<!\w)(?:days?|weeks?|months?|daily)(?!\w)")
_OTHER = _sign(
    r"(?<!\w)و?بلع(?:ت|ه|ها)?\s+(?:\w+\s+)?(?:دبوس|مسمار|ابره|عمله|خرزه|زرار|لعبه|ازاز|قزاز|زجاج|مغناطيس)(?!\w)",
    r"swallowed\s+(?:\w+\s+){0,3}?(?:pin|needle|nail|toy|glass|magnet|button|pills|tablets|batter\w+|coin|bleach|chlorine|cleaner|detergent)|dr[aiu]nk\s+(?:\w+\s+){0,2}?(?:bleach|chlorine|cleaner|detergent)",
    r"(?<!\w)و?حاسس\w*\s+(?:اني\s+|ان\w*\s+)?[هب]موت(?!\w)" + _FROM_PAIN,
    r"قلب(?:ي|ه|ها)\s+[بيت]{1,2}(?:دق|ضرب|خبط)\s+(?:جامد|بسرعه|اوي|جدا)",
    r"(?<!\w)[وف]?قلب(?:ي|ه|ها)\s+(?:\w+\s+)?(?:[بيت]{1,2}وجع\w*|واجع\w*|وقف|[هبي]{1,2}قف)|(?:وجع|الم)\s+(?:جامد\s+)?في\s+قلب\w*",
    r"(?:مبقتش|مش)\s+شايف\w*\s+(?:بعين\w*|خالص)",
    r"heart\s+(?:has\s+|is\s+)?(?:stopp\w+|hurts?|racing)",
)


def _shows_a_sign(norm: str) -> bool:
    signs = (
        _BLEEDS, _CANNOT_BREATHE, _CANNOT_SWALLOW, _SWOLLEN_ENOUGH, _REACTS, _NEURO_BODY, _NO_RESPONSE,
        _ILL_NO_RESPONSE, _LOW_SUGAR, _OTHER,
    )  # fmt: skip
    if any(sign.search(norm) for sign in signs):
        return True
    if _SWOLLEN_FACE.search(norm) and _IS_SPREADING.search(norm):
        return True
    if _SWOLLEN.search(norm) and _FEVERISH.search(norm) and not _GUM_OR_TOOTH.search(norm):
        return True
    if _NEURO_FACE.search(norm) and not _NUMBED.search(norm):
        return True
    if _OVER_DAYS.search(norm):
        return False
    return bool(_MANY_AT_ONCE.search(norm) or (_TOO_MANY.search(norm) and not _NO_USE.search(norm)))


# --- Words that sound like a sign and are not one ---

_CONTRACTION = re.compile(
    r"(?<!\w)(ca|wo|do|does|did|is|are|was|has|have|could|would)nt(?!\w)"
)  # "cant" is typed as often as "can't"
_NOT_THE_SIGN = re.compile(
    r"(?:ضغط|سكر|فصيله|سيوله|تحليل|تحاليل|صوره|نقل|بنك|مرض|امراض|انيميا)\s+(?:في\s+)?(?:ال)?دم(?!\w)"
    r"|ريحه\s+(?:ال)?نفس\w*|اسعافات"
    r"|(?<!\w)(?:bad|smelly|fresh|morning)\s+breath|blood\s+(?:pressure|tests?|types?|thinners?|sugar(?=\s+(?:test|level)))"
)
_SIGN_NAME = (
    r"(?:ال)?(?:(?:صعوبه|مشكله|ضيق|مشاكل)(?:\s+(?:في\s+)?(?:ال)?(?:تنفس|بلع|نفس))(?:\s+(?:و|او\s+|ولا\s+)(?:ال)?(?:تنفس|بلع))?"
    r"|(?:وجع|الم)\s+في\s+(?:ال)?صدر\w*|نزيف|دم|تورم|ورم|انتفاخ|حراره|سخونيه|طفح|هرش|حكه|تنميل|اغماء|تشنج\w*|حساسيه|كرشه\s+نفس)(?!\w)"
)
_SIGN_NAME_EN = (
    r"(?:(?:trouble|difficulty|problems?|issues?)\s+(?:breathing|swallowing)(?:\s+(?:or|and)\s+(?:breathing|swallowing))?"
    r"|shortness\s+of\s+breath|chest\s+pain|allergic\s+reactions?|bleeding|blood|swelling|swollen|fever|temperature|rash|numbness)(?!\w)"
)
_DENIED = re.compile(
    r"(?<!\w)و?(?:مفيش|مافيش|معنديش|ماعنديش|معندوش|معندهاش|مجاليش|مجالوش|مجالهاش|مش\s+عندي|من\s+غير|بدون|مكنش\s+في|مبقاش\s+في)\s+"
    rf"(?:(?:عندي|عنده|عندها|في|فيه|اي)\s+){{0,2}}{_SIGN_NAME}(?:\s+(?:شديده?|جامده?))?(?:\s+(?:ولا\s+|او\s+|و)(?:اي\s+)?{_SIGN_NAME})*"
    rf"|(?<!\w)لا\s+{_SIGN_NAME}\s+ولا\s+{_SIGN_NAME}"
    r"|(?<!\w)(?:و|ف)?(?:مش|مبقتش|مبقاش|بطل|بطلت)\s+[بيتن]{1,2}نزف\w*"
    rf"|(?<!\w)(?:no|without|not|never\s+had|(?:do|does|did)(?:n't|\s+not)\s+have)\s+(?:any\s+|a\s+|an\s+|much\s+)?{_SIGN_NAME_EN}(?:\s+(?:or|and|nor)\s+(?:any\s+)?{_SIGN_NAME_EN})*"
)
_IT_STOPPED = re.compile(
    r"(?<!\w)و?(?:ال)?(?:نزيف|دم)\s+(?:(?:الحمد\s+لله|خلاص)\s+)?(?:وقف|بطل|راح)(?!\w)(?!.*(?:رجع|تاني|بدا|لسه|مش))"
)

# "Does an extraction bleed?" asks about a treatment. Nobody says that it is happening.
_ASKS = re.compile(
    r"^(?:و|طب\s+|طيب\s+|يعني\s+)?(?:هل|هو|ممكن|لو)(?!\w)|^(?:and\s+|so\s+)?(?:do|does|is|are|can|could|will|would|what|how|should)(?!\w)"
)
_IN_GENERAL = re.compile(
    r"^(?=.*(?:(?<!\w)[وفب]?(?:ال)?(?:خلع|زرع|زراعه|عمليه|جراحه|حشو|تقويم|تنضيف|تنظيف|بنج|ليزر|تركيب\w*|تبييض|علاج|عصب)(?!\w)))"
    r"(?=.*(?:(?<!\w)(?:هل|في|فيه|فيها|طبيعي|ممكن|احتمال|نسبه|خطر|لو)(?!\w)|(?<!\w)[بيته]{1,2}(?:عمل|سبب|جيب|حصل|بقي|كون)\w*))"
    r"|^(?=.*(?:extraction|implant|surgery|filling|braces|cleaning|an(?:a)?esth\w*|root\s+canal|whitening|treatment))"
)
_ABOUT_SOMEBODY = re.compile(
    rf"(?<!\w)[وف]?(?:عند(?:ي|ه|ها|نا)|جال(?:ي|ه|ها)|حصل(?:ي|ه|ها|لي|له|لها)|خلعت|خلعنا|خلع(?:ها|ه)|عملت|زرعت|حشيت|لسه|دلوقتي|امبارح|النهارده|مش)(?!\w)"
    rf"|{_PERSON}|(?<!\w)(?:i|i'm|i've|my|me|he|she|his|her|him|we|our|now|still|{_PERSON_EN})(?!\w)"
)
_ASKED_ABOUT = re.compile(
    rf"{_SIGN_NAME}(?:\s+(?:شديده?|جامده?))?|جلطه|تسمم|[بيت]{{1,2}}نزف|(?:heavy|severe|bad)\s+{_SIGN_NAME_EN}|{_SIGN_NAME_EN}|a\s+lot|stroke"
)

# Asking about the emergency service, its number or its hours
_WANTS_NOW = re.compile(
    r"(?<!\w)[وف]?(?:عندي|عندنا|عنده|عندها|حاله|دي|ده|محتاج\w*|عايز\w*|عاوز\w*|بسرعه|ابعت\w*|هات\w*|الحق\w*|حالا|فورا|كلمو\w*|اتصل\w*|ساعدو\w*)(?!\w)"
    rf"|{_PERSON}|(?<!\w)(?:i|i'm|i've|my|we|this|it|it's|he|she|send|help|please|now|urgent\w*)(?!\w)"
)
_WANTS_TO_KNOW = re.compile(
    r"(?:عايز|عاوز|محتاج)\w*\s+(?:اعرف|اسال|استفسر)\w*|(?:i\s+)?(?:want|would\s+like|need)\s+to\s+(?:know|ask)"
)
_SERVICE = re.compile(
    r"(?:رقم|خط|تليفون|نمره|قسم|خدمه|خدمات|دكتور|دكاتره|حالات|كشف|سعر|مواعيد|ساعات)\s+(?:\w+\s+)?(?:ال)?طواري?(?!\w)"
    r"|(?<!\w)[وف]?(?:عندكم|عندكو|في|فيه|انتو|انتوا|العياده|[بيت]{1,2}(?:شتغل|فتح|قدم|ستقبل|قبل|اخد|عمل|كشف|غطي)\w*|شغالين|فاتحين|متاح)\s+(?:\w+\s+){0,2}?(?:ال)?طواري?(?!\w)"
    r"|(?:ال)?طواري?\s+(?:\w+\s+){0,2}?(?:عندكم|عندكو|كام|بكام|امتي|شغال\w*|فاتح\w*|مفتوح\w*|متاح\w*|بالليل|يوم|24)(?!\w)"
)
_SERVICE_NAME = re.compile(r"(?:حالات\s+)?(?:ال)?طواري?(?!\w)|(?<!\w)emergency(?!\w)")
_SERVICE_EN = re.compile(
    r"^(?:\w+\s+)?(?:do|does|is|are|what|what's|when|where|how|which|can|could)(?!\w).*(?<!\w)emergency(?!\w)"
    r"|emergency\s+(?:\w+\s+)?(?:hours|number|line|phone)(?!\w)"
)
# "الإسعاف" is also a square, a street and a metro station in Cairo.
_AMBULANCE_PLACE = re.compile(
    r"(?<!\w)[وفب]?(?:ال)?(?:مترو|محطه|ميدان|شارع|موقف|كوبري|منطقه|نقطه|مركز|مبني)\s+(?:\w+\s+)?(?:ال)?اسعاف(?!\w)"
    r"|(?:near|next\s+to|behind|opposite|beside)\s+(?:the\s+)?ambulance(?:\s+(?:station|building|street))?|ambulance\s+(?:station|building|street|metro)"
)


def _ordinary_removed(text: str) -> str:
    """The message with " | " between its phrases, without words that only sound like a sign."""
    parts = _ENDS.split(text)
    ends = [*_ENDS.findall(text), ""]
    kept = []
    for part, end in zip(parts, ends, strict=True):
        norm = _CONTRACTION.sub(r"\1n't", normalize(part)).replace("can not ", "cannot ")
        norm = _AMBULANCE_PLACE.sub(" ", _NOT_THE_SIGN.sub(" ", norm))
        norm = _IT_STOPPED.sub(" ", _DENIED.sub(" ", norm))
        asks = end in {"?", "؟"} or _ASKS.search(norm)
        if asks and _IN_GENERAL.search(norm) and not _ABOUT_SOMEBODY.search(norm):
            norm = _ASKED_ABOUT.sub(" ", norm)
        service = _SERVICE.search(norm) or _SERVICE_EN.search(norm)
        if service and not _WANTS_NOW.search(_WANTS_TO_KNOW.sub(" ", norm)):
            norm = _SERVICE_NAME.sub(" ", norm)
        kept.append(" ".join(norm.split()))
    return " | ".join(kept)


def is_emergency(text: str) -> bool:
    phrases = _without_long_ago(_CLINIC_EMERGENCY.sub(" ", _ordinary_removed(text)))
    norm = " ".join(phrases.replace("|", " ").split())
    if _BRUSHING.search(norm) and not _SEVERE.search(norm):
        norm = _BLEEDING.sub(" ", norm)
    # "I was talking to my father, the phone fell and he does not answer" stays an emergency.
    if not _PERSON_RE.search(norm):
        norm = _PHONE_FELL.sub(" ", norm)
    norm = _without_tooth_sensitivity(norm)
    return _EMERGENCY_RE.search(norm) is not None or _shows_a_sign(norm)


# --- Asking for a person (R-8) ---

_TALK = r"(?:اكلم|نكلم|اتكلم\s+مع|كلمني\s+مع|حولني|حوليني|تحولني|تحوليني|وصلني|وصليني|توصلني|توصليني|يكلمني|تكلمني|يرد\s+علي\w*|رد\s+علي\w*|ارد\s+علي)"
_STAFF = r"موظف\w*|بني\s+ادم\w*|انسان\w*|بشر\w*|استقبال|سكرتير\w*|ريسبشن|مدير\w*|خدمه\s+(?:ال)?عملاء"
_STAFF_EN = r"(?:real\s+|actual\s+)?(?:human(?:\s+being)?|person|receptionist|agent|operator|representative)"
_PERSON_REQUEST = re.compile(
    rf"(?<!\w){_TALK}(?!\w)\s+(?:\w+\s+){{0,2}}?(?<!\w)(?:بال|لل|ال|ب|ل)?(?:(?<!ال)حد|شخص|دكتور\w*|{_STAFF})(?!\w)"
    rf"|(?<!\w)كلمني\s+(?:ال)?(?:{_STAFF})(?!\w)"
    rf"|(?<!\w)(?:حد|{_STAFF})\s+(?:\w+\s+){{0,2}}?(?:يكلمني|يرد\s+علي\w*|اكلمه|يتصل\s+بي\w*)(?!\w)"
    rf"|(?<!\w)(?:عايز\w*|عاوز\w*|محتاج\w*|هات\w*|ابعت\w*|ناد\w*|اديني|ادوني|اديلي)\s+(?:(?:ال)?(?:{_STAFF})|حد\s+(?:بشر\w*|حقيقي|من\s+(?:ال)?(?:عياده|استقبال|موظفين))|شخص\s+حقيقي)(?!\w)"
    r"|(?:speak|talk|transfer\s+me|connect\s+me|put\s+me\s+through)\s+(?:to|with)\s+(?:\w+\s+){0,2}(?:human|person|someone|somebody|receptionist|agent|operator|representative|staff|manager|doctor|reception)(?!\w)"
    rf"|(?:want|need|get\s+me|give\s+me)\s+(?:a|an|the)\s+{_STAFF_EN}(?!\w)"
    rf"|(?<!\w){_STAFF_EN}\s+please(?!\w)|please\s+(?:a\s+)?{_STAFF_EN}(?!\w)|^(?:a\s+)?{_STAFF_EN}$"
    # Only the name of a person, and nothing else.
    r"|^(?:ال)?(?:موظف\w*|بني\s+ادم\w*|استقبال|سكرتير\w*|خدمه\s+(?:ال)?عملاء)(?:\s+(?:لو\s+سمحت\w*|من\s+فضلك))?$"
    # Not wanting to talk to a machine is asking for a person.
    r"|(?:مش|مو)\s+(?:عايز\w*|عاوز\w*)\s+(?:(?:اكلم|اتكلم\s+مع)\s+)?(?:حد\s+)?(?:ال)?(?:اله|الي|روبوت|مكنه|ماكينه|كمبيوتر|برنامج)(?!\w)"
    r"|don'?t\s+want\s+to\s+(?:talk|speak)\s+(?:to|with)\s+(?:a|an)\s+(?:\w+\s+)?(?:robot|bot|machine|computer|ai)(?!\w)"
    r"|(?:3ayez|3awez|3ayz|3awz)\s+akallem\s+(?:7ad|had|mowazaf)"
)
_NOT_WANTED = re.compile(
    r"(?:مش|مو)\s+(?:عايز\w*|عاوز\w*|محتاج\w*)\s+(?:\w+\s+)?$|(?:don'?t|not)\s+(?:want|need)\s+to\s+$"
    # Here the match itself starts with "want".
    r"|(?:مش|مو)\s+$|(?:don'?t|not)\s+$"
)


def asks_for_person(text: str) -> bool:
    norm = normalize(text)
    match = _PERSON_REQUEST.search(norm)
    while match:
        if not _NOT_WANTED.search(norm[: match.start()]):
            return True
        # A refusal may hide a real request, even one inside the refused words, so look again from there.
        match = _PERSON_REQUEST.search(norm, match.start() + 1)
    return False


# --- A clear yes (R-5) ---

_YES = set(
    "ايوه ايوا ايو اه اها ااه نعم تمام ماشي موافق موافقه اوك اوكي اوكيه اكد اكدي اكده اكيد طبعا مظبوط مضبوط صح "
    "صحيح اتفقنا yes yeah yep yup ok okay sure confirm confirmed correct right absolutely ahead "
    "aywa aiwa ah tamam mashy mashi".split()
)
_YES_FOR: dict[ProposalKind, set[str]] = {
    "book": set("احجز احجزي احجزه احجزلي احجزهولي book".split()),
    # Not "غير": it also means "not", and "غيره" means "another one".
    "reschedule": set("انقل انقلي انقله انقليه move".split()),
    "cancel": set("الغي الغيه الغيها cancel".split()),
}
# What the yes may be about. "Confirm the booking" after "I will cancel it" is not a yes to cancelling.
_ABOUT: dict[ProposalKind, set[str]] = {
    "book": set("الحجز الميعاد الموعد appointment booking".split()),
    "reschedule": set("التغيير النقل الميعاد الموعد appointment".split()),
    "cancel": set("الالغاء cancellation".split()),
}
_KEPT = set("الحجز الميعاد الموعد appointment booking".split())
_FILLER = set(
    "يا فندم حضرتك من فضلك لو سمحت سمحتي شكرا كده كدا طيب خلاص ان شاء الله باذن بالظبط جدا "
    "عليه please thanks thank you it that's thats is that go the i".split()
)
_NO = set("لا لاء مش بلاش استني غلط لسه no nope wait wrong don't dont not la2 laa".split())
_AGREED = _YES | set("مناسب مناسبه متاكد متاكده مظبوطه مضبوطه صحيحه موافقين".split())
_PRESENT = set(
    "معاك معاكي معاكم موجود موجوده سامع سامعك سامعه هنا لسه الو here still there i'm im am hello".split()
)
_MAX_YES_WORDS = 8


def read_answer(text: str, kind: ProposalKind) -> Answer:
    """Judge the message right after a read-back. Yes only when every word fits a plain yes."""
    words = normalize(text).split()
    if any(word in _NO for word in words):
        return "no"
    if any(word == "غير" and after in _AGREED for word, after in pairwise(words)):
        return "no"
    yes = _YES | _YES_FOR[kind]
    fits = yes | _FILLER | _ABOUT[kind]
    if kind == "cancel" and any(word in _YES_FOR["cancel"] for word in words):
        if any(word in _ABOUT["cancel"] for word in words):
            return "no"  # "cancel the cancellation"
        fits = fits | _KEPT
    question = "?" in text or "؟" in text or words[:1] == ["is"]
    # Filler alone never counts. "If God wills" by itself is not a clear yes.
    plain = any(w in yes for w in words) and all(w in fits for w in words)
    return "yes" if plain and not question and len(words) <= _MAX_YES_WORDS else "unclear"


_CONFIRM = re.compile(
    r"(?<!\w)(?:ا?اكد|تاكيد|ناكد|[نا]كمل|تفاصيل|\w*حجز\w*|لسه عايز\w*|confirm|book|booking|details)(?!\w)"
)
_SOMETHING_ELSE = re.compile(r"لغ[يا]|غير|ميعاد تاني|حجز تاني|cancel|change|another")


def asks_to_confirm(text: str) -> bool:
    """A question of ours about the details that wait for a yes. The dot of "د." does not end a sentence."""
    question = (
        normalize(re.split(r"(?<=\w\w)[.!]|\n", text.rstrip(" .!\n"))[-1]) if re.search(r"[؟?]", text) else ""
    )
    return bool(_CONFIRM.search(question)) and not _SOMETHING_ELSE.search(question)


def says_present(text: str) -> bool:
    """An answer to "Are you still there?" and nothing more."""
    words = normalize(text).split()
    here = _YES | _PRESENT
    return any(w in here for w in words) and all(w in here or w in _FILLER for w in words)


# --- What the caller really said, so that the model cannot add to it ---

_CANCEL_WORDS = re.compile(
    r"(?<!\w)\w{0,3}(?:لغي|لغو|لغا)\w*|كنسل\w*|cancel\w*|(?<!\w)(?:شيل|امسح)\w*"
    r"|(?:مش|مو)\s+(?:هقدر|هعرف|قادر\w*|هاجي|جاي\w*|عايز\w*|عاوز\w*|محتاج\w*)|can'?t\s+(?:come|make)"
)
_NOT_A_NAME = set(
    "المريض مريض المريضه مريضه المتصل متصل المتصله العميل عميل حضرتك الاسم اسم مجهول معروف".split()
)
_MY_NAME = re.compile(r"(?<!\w)[وف]?(?:اسمي|my\s+name\s+is)\s+(\w+)")


def speaks_of_cancelling(text: str) -> bool:
    return _CANCEL_WORDS.search(normalize(text)) is not None


def name_was_said(name: str, said: list[str]) -> bool:
    """Every word of the name is in the caller's messages. Names said in Latin letters cannot be compared."""
    words = normalize(name).split()
    if not words or any(word in _NOT_A_NAME for word in words):
        return False
    texts = [normalize(text) for text in said]
    if any(re.search(r"[a-z]{2}", text) for text in texts):
        return True
    heard = "|".join(text.replace(" ", "") for text in texts)
    return all(word in heard for word in words)


def phone_was_said(phone: str, said: list[str]) -> bool:
    """The number is in the caller's messages, also in parts. One said in words cannot be compared."""
    if any(sum(w in _NUMBER_WORDS for w in normalize(text).split()) >= 4 for text in said):
        return True
    digits = re.sub(r"\D", "", latin_digits(phone)).lstrip("0").removeprefix("20").lstrip("0")
    return bool(digits) and digits in re.sub(r"\D", "", latin_digits("".join(said)))


def own_name(said: list[str]) -> str | None:
    """The first name after "my name is", the last time the caller said it."""
    found = [match[1] for text in said for match in _MY_NAME.finditer(normalize(text))]
    return found[-1] if found else None


# --- Phone numbers and language ---

_MOBILE = re.compile(r"(?<!\d)(?:\+?20|0020)?0?(1[0125]\d{8})(?!\d)")
_NUMBER_WORDS = set(
    "صفر زيرو واحد اتنين اثنين تلاته ثلاثه اربعه خمسه سته سبعه تمانيه ثمانيه تسعه عشره حداشر اتناشر خمستاشر "
    "zero one two three four five six seven eight nine".split()
)


def find_mobile(text: str) -> str | None:
    """An Egyptian mobile number written in digits, in the form the API stores."""
    compact = re.sub(r"(?<=\d)[\s\-().]+(?=\d)", "", latin_digits(text))
    match = _MOBILE.search(compact)
    return f"0{match.group(1)}" if match else None


def says_a_number(text: str) -> bool:
    """The caller may have given a phone number of any kind, in digits or words."""
    norm = normalize(text)
    return len(re.findall(r"\d", norm)) >= 5 or sum(w in _NUMBER_WORDS for w in norm.split()) >= 4


def number_as_said(text: str, limit: int) -> str:
    """A short message as it is, or the part of a long one that ends with the number."""
    if len(text) <= limit:
        return text
    runs = list(re.finditer(r"\+?\d(?:[\s\-().]*\d){4,}", latin_digits(text)))
    words = [
        w
        for w in re.finditer(r"\S+", text)
        if set(normalize(w[0]).split()) & _NUMBER_WORDS or re.search(r"\d", w[0])
    ]
    end = (runs or words)[-1].end() if runs or words else limit
    return text[max(0, end - limit) : end].strip()


_ENGLISH = set(
    "the a an is are do you i i'm my me to for of in at on want need can could would book appointment doctor "
    "hello hi what when how where who please have tomorrow today cancel change help speak english with it".split()
)


def language_of(text: str, before: Language) -> Language:
    """The language of this message. Short or unclear messages keep the one before."""
    if has_arabic(text):
        return "ar"
    words = re.findall(r"[a-z']+", text.lower())
    return "en" if sum(w in _ENGLISH for w in words) >= 2 else before
