"""Every sentence the code says by itself, in Egyptian Arabic and English."""

from typing import Any

from .rules import Language, ProposalKind

Json = dict[str, Any]

_TEXTS: dict[str, tuple[str, str]] = {
    # R-1: the first line says that it is an AI.
    "greeting": (
        "أهلاً بحضرتك في {clinic}. أنا مساعد آلي بالذكاء الاصطناعي، مش موظف. أقدر أساعد حضرتك إزاي؟",
        "Welcome to {clinic}. I am an AI assistant, not a person. How can I help you?",
    ),
    # R-3: the wording is fixed in section 8 of the architecture.
    "emergency": (
        "دي ممكن تكون حالة طارئة. اتصل بالإسعاف على 123 أو روح لأقرب مستشفى دلوقتي.",
        "This may be an emergency. Call an ambulance on 123 or go to the nearest hospital now.",
    ),
    "emergency_told": ("وأنا بلّغت الاستقبال.", "I have alerted the reception."),
    "emergency_ask_phone": (
        "لو تقدر، قول رقم موبايلك عشان الاستقبال يكلمك.",
        "If you can, tell me your mobile number so the reception can call you.",
    ),
    "checking": ("ثانية واحدة أشوف لحضرتك.", "One moment, let me check."),
    "still_there": ("حضرتك لسه معايا؟", "Are you still there?"),
    "bye": ("شكرًا لاتصال حضرتك. مع السلامة.", "Thank you for calling. Goodbye."),
    "bye_silence": ("واضح إن حضرتك مش معايا. مع السلامة.", "It seems you are not there. Goodbye."),
    "bye_time": (
        "وقت المكالمة خلص. تقدر تكلمنا تاني. مع السلامة.",
        "The time for this call is up. You can call again. Goodbye.",
    ),
    "handed_over_ask": (
        "تمام، بلّغت الاستقبال. ممكن اسم حضرتك ورقم الموبايل عشان يكلموك؟",
        "Of course, I have told the reception. May I have your name and mobile number so they can call you?",
    ),
    "handed_over": (
        "تمام، بلّغت الاستقبال وهيكلموا حضرتك على الرقم اللي معايا.",
        "Of course, I have told the reception. They will call you on the number I have.",
    ),
    "not_understood_ask": (
        "معلش، مقدرتش أفهم حضرتك كويس. بلّغت الاستقبال يساعدك. ممكن الاسم ورقم الموبايل عشان يكلموك؟",
        "Sorry, I could not understand you well. I have asked the reception to help. "
        "May I have your name and mobile number so they can call you?",
    ),
    "not_understood": (
        "معلش، مقدرتش أفهم حضرتك كويس. بلّغت الاستقبال وهيكلموا حضرتك.",
        "Sorry, I could not understand you well. I have told the reception and they will call you.",
    ),
    "handover_failed": (
        "معلش، عندي مشكلة دلوقتي ومش قادر أكمل. ممكن تكلم العيادة على {phone}.",
        "Sorry, I have a problem right now and cannot go on. Please call the clinic on {phone}.",
    ),
    "say_again": ("معلش، ممكن تقولها تاني بطريقة تانية؟", "Sorry, could you say that in another way?"),
    "problem": (
        "معلش، حصلت مشكلة عندي. لو دي حالة طارئة اتصل بالإسعاف على 123. ولو لأ، ممكن تقول تاني؟",
        "Sorry, something went wrong on my side. If this is an emergency, call an ambulance on 123. If not, could you say that again?",
    ),
    "not_sure": (
        "المعلومة دي مش مؤكدة عندي. تحب أخلي الاستقبال يكلم حضرتك؟",
        "I am not sure about that. Would you like the reception to call you?",
    ),
    # Instead of a sentence from the model that claims something was saved.
    "nothing_saved": (
        "لسه مفيش أي حاجة اتسجلت في المكالمة دي. تحب أعمل لحضرتك إيه؟",
        "Nothing has been saved in this call yet. What would you like me to do?",
    ),
    "only_saved": (
        "اللي اتسجل في المكالمة دي: {facts} غير كده مفيش حاجة اتسجلت. تحب حاجة تانية؟",
        "Saved in this call: {facts} Nothing else was saved. Would you like anything else?",
    ),
    "offer_one": ("المتاح {a}. يناسب حضرتك؟", "The free time is {a}. Does that suit you?"),
    "offer_two": (
        "المتاح {a}، أو {b}. أنهي يناسب حضرتك؟",
        "The free times are {a}, or {b}. Which one suits you?",
    ),
    "no_times": (
        "مفيش مواعيد متاحة قريبة. تحب يوم تاني؟",
        "There is no free time close to that. Would you like another day?",
    ),
    "just_taken": (
        "معلش، الميعاد ده مبقاش متاح ومتسجلش.",
        "Sorry, that time is no longer free, so nothing was saved.",
    ),
    "done_book": (
        "تم الحجز عند {doctor} {label}. أقدر أساعد حضرتك في حاجة تانية؟",
        "You are booked with {doctor} on {label}. Is there anything else?",
    ),
    "done_reschedule": (
        "تم نقل الميعاد إلى {label} عند {doctor}. أقدر أساعد حضرتك في حاجة تانية؟",
        "Your appointment was moved to {label} with {doctor}. Is there anything else?",
    ),
    "done_cancel": (
        "تم إلغاء الميعاد عند {doctor} {label}. أقدر أساعد حضرتك في حاجة تانية؟",
        "Your appointment with {doctor} on {label} was cancelled. Is there anything else?",
    ),
    "confirm_unknown": (
        "معلش، مش قادر أتأكد إن الطلب اتسجل. قول لي أيوه وأنا أجرب تاني.",
        "Sorry, I cannot tell whether that was saved. Say yes and I will try again.",
    ),
    "confirm_changed": (
        "معلش، الميعاد ده اتغير ومقدرتش أسجل الطلب. تحب نبدأ من الأول؟",
        "Sorry, that appointment has changed and I could not save the request. Shall we start again?",
    ),
    "call_over": (
        "معلش، المكالمة دي انتهت. تقدر تكلمنا تاني. مع السلامة.",
        "Sorry, this call has ended. You can call again. Goodbye.",
    ),
}

DONE: dict[ProposalKind, str] = {
    "book": "done_book",
    "reschedule": "done_reschedule",
    "cancel": "done_cancel",
}

# The same facts for the staff, in the call summary.
FACTS_AR: dict[ProposalKind, str] = {
    "book": "تم الحجز عند {doctor} {label}.",
    "reschedule": "تم نقل الميعاد إلى {label} عند {doctor}.",
    "cancel": "تم إلغاء الميعاد عند {doctor} {label}.",
}
FACTS_EN: dict[ProposalKind, str] = {
    "book": "a booking with {doctor} on {label}.",
    "reschedule": "an appointment moved to {label} with {doctor}.",
    "cancel": "a cancelled appointment with {doctor} on {label}.",
}

REASONS_AR: dict[str, str] = {
    "past": "الوقت ده عدّى",
    "too_far": "الحجز متاح لحد 60 يوم قدام بس",
    "holiday": "العيادة إجازة في اليوم ده",
    "doctor_off": "الدكتور مش موجود في اليوم ده",
    "outside_hours": "الوقت ده بره مواعيد الدكتور",
    "not_a_start_time": "مفيش كشف بيبدأ في الوقت ده بالظبط",
    "taken": "الميعاد ده محجوز",
}

# What the model should do about an error from the API. The caller never hears these texts as they are.
ERROR_HINTS: dict[str, str] = {
    "validation_failed": "في بيانات ناقصة أو غلط. راجع البيانات، ولو محتاج اسأل المتصل.",
    "invalid_phone": "رقم الموبايل مش مظبوط. لازم 11 رقم يبدأ بـ 010 أو 011 أو 012 أو 015. اطلب الرقم تاني.",
    "not_found": "الاختيار ده مش موجود. دوّر تاني أو اسأل المتصل.",
    "slot_unavailable": "الميعاد مش متاح. قول السبب واعرض الاختيارات الجديدة.",
    "same_slot": "ده نفس الميعاد الحالي. اسأل المتصل عايز ينقله لإمتى.",
    "appointment_in_past": "الميعاد ده بدأ خلاص ومينفعش يتغير.",
    "appointment_cancelled": "الميعاد ده ملغي أصلًا.",
}

START_ERRORS: dict[str, str] = {
    "bad_service_key": "المفتاح AI_SERVICE_KEY مش نفس المفتاح اللي عند الـ API.",
    "clinic_not_found": "نسخة العيادة دي مش موجودة أو عدّى عليها 24 ساعة. ابدأ نسخة جديدة من الموقع.",
    "visitor_limit_reached": "وصلت لحد المكالمات بتاعك النهارده. جرّب تاني بعد {resets}.",
    "daily_limit_reached": "التجربة وصلت لحد المكالمات بتاع اليوم. جرّب تاني بعد {resets}.",
    "call_ended": "المكالمة دي انتهت.",
    "call_id_taken": "حصلت مشكلة في رقم المكالمة. شغّل الأمر تاني.",
}


def phrase(name: str, language: Language, **values: str) -> str:
    return _TEXTS[name][0 if language == "ar" else 1].format(**values)


def fixed_texts() -> dict[str, tuple[str, str]]:
    return dict(_TEXTS)


def slot_words(slot: Json, language: Language) -> str:
    """A free time as the caller hears it. The label comes from the API (section 6.5)."""
    if language == "ar":
        return f"{slot['labelAr']} مع {slot['doctorNameAr']}"
    return f"{slot['labelEn']} with {slot['doctorNameEn']}"
