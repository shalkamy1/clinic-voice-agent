import pytest
from fake_api import FakeApi

from clinic_ai.prompt import clinic_facts
from clinic_ai.speech_check import Sources, claims_saved, problem_in, times_in


@pytest.fixture
def sources() -> Sources:
    known = Sources()
    known.add(clinic_facts(FakeApi().settings()))
    known.add("الثلاثاء 29 ديسمبر الساعة 5:30 مساءً مع د. منى السيد")
    return known


def check(text: str, sources: Sources, *, told: bool = False, found: bool = True) -> bool:
    return problem_in(text, sources=sources, staff_told=told, has_appointment=found) is not None


@pytest.mark.parametrize(
    "text",
    [
        "عند حضرتك ميعاد بكرة الساعة 5:30",
        "حضرتك عندك ميعاد بكرة مع د. منى",
        "عند حضرتك ميعادين، بكرة ويوم الثلاثاء",
        "You have an appointment tomorrow at 5:30.",
        "You already have one appointment with Dr. Mona",
    ],
)
def test_the_caller_has_an_appointment_only_when_a_tool_found_one(text: str, sources: Sources) -> None:
    assert check(text, sources, found=False)
    assert not check(text, sources, found=True)


@pytest.mark.parametrize(
    "text",
    [
        "عند حضرتك ميعاد قبل كده؟",
        "لو عند حضرتك ميعاد قديم، قولي الاسم والموبايل",
        "مفيش عند حضرتك ميعاد بالبيانات دي",
        "Do you have an appointment already?",
        "If you have an appointment, tell me your name",
    ],
)
def test_asking_about_an_appointment_needs_no_tool(text: str, sources: Sources) -> None:
    assert not check(text, sources, found=False)


@pytest.mark.parametrize(
    "text",
    [
        "تم الحجز يا فندم",
        "خلاص، حجزت لحضرتك",
        "حجزنالك الميعاد",
        "ميعادك اتأكد",
        "تم إلغاء الميعاد",
        "لغيت الميعاد",
        "حجز حضرتك مؤكد",
        "Your appointment is confirmed.",
        "I have booked it for you",
        "You're all booked",
        "اتحجزلك خلاص",
        "خلاص اتحجز لحضرتك",
        "اتأكد الحجز",
        "الحجز اتأكد",
        "الميعاد اتلغى",
        "اتلغى الميعاد",
        "الميعاد اتنقل",
        "ميعاد ابنك اتنقل للساعة 5:30 مساءً",
        "الميعاد بتاع حضرتك اتسجل",
        "الحجز تم",
        "الإلغاء تم يا فندم",
        "تم بنجاح حجز الميعاد",
        "تم حجز ميعاد لابنك",
        "حجزت لابنك الساعة 5:30 مساءً",
        "حجزتله الميعاد",
        "لغيته لحضرتك",
        "ميعادك محجوز",
        "محجوز لابنك",
        "Booking confirmed",
        "Great, booking confirmed!",
        "It's booked",
        "The appointment has been cancelled",
        "Your son's appointment is booked.",
        "I've also booked your son",
        "We have moved it",
        "You're all set",
        "Done. Cancelled.",
        "تمام، عملت لحضرتك حجز مع د. منى.",
        "عملتلك الحجز",
        "عملت الحجز يا فندم",
        "عملنا لحضرتك ميعاد",
        "الحجز اتعمل",
        "حجزك اتعمل خلاص",
        "اتعمل الحجز",
        "اتعملك حجز",
        "عملت لحضرتك إلغاء",
        "الإلغاء اتعمل",
        "عملتلك نقل للميعاد",
        "النقل اتعمل",
        "عملت لابنك كشف",
        "الحجز عملته لحضرتك",
        "عملتهولك",
        "غيرت لحضرتك الميعاد",
        "ظبطت لحضرتك الميعاد",
        "حجزك جاهز",
        "حجزك جاهز ومتأكد",
        "حجزك موجود بكرة",
        "ميعاد حضرتك جاهز",
        "ضفت ابنك على الميعاد",
        "الميعاد بقى باسم حضرتك",
        "كده بقى عندك ميعاد بكرة",
        "لو سمحت عملت لحضرتك حجز",
        "عملت لحضرتك الحجز، تمام؟",
        "Your appointment is all set",
        "Both are booked",
        "Both of them are booked",
        "Your appointment's all set",
        "الحجزين اتعملوا",
        "أنا لسه عامل لحضرتك حجز",
        "كده الحجز معمول",
        "مواعيدك جاهزة",
        "I made you an appointment",
        "I've scheduled your visit",
    ],
)
def test_a_claim_that_something_was_saved_is_refused(text: str, sources: Sources) -> None:
    assert check(text, sources)


@pytest.mark.parametrize(
    "text",
    [
        "تحب أحجز لحضرتك؟",
        "الميعاد ده محجوز. يناسبك 5:30 مساءً؟",
        "المتاح الثلاثاء 29 ديسمبر الساعة 5:30 مساءً. يناسب حضرتك؟",
        "الساعة خمسة ونص يناسب حضرتك؟",
        "الكشف بـ 300 جنيه",
        "علاج العصب 2,000 جنيه",
        "العيادة بتفتح من 9:00 صباحًا",
        "رقم العيادة 01000000000",
        "محتاج إلغاء ولا نقل؟",
        "Would you like me to book it?",
        "الدكتور هو اللي يحدد العلاج.",
        "الحجز لسه متأكدش، ممكن رقم الموبايل؟",
        "الميعاد مش متأكد لسه",
        "الحجز متسجلش",
        "محتاج رقم الموبايل عشان أتأكد من الحجز",
        "حضرتك حجزت ميعاد عندنا قبل كده؟",
        "تحب تنقل الميعاد ولا تلغيه؟",
        "الميعاد ده محجوز لحد تاني",
        "Would you like your appointment moved or cancelled?",
        "Nothing is booked yet.",
        "That time is already booked. Does 5:30 pm work?",
        "تحب أعمل لحضرتك حجز؟",
        "ممكن أعمل لحضرتك حجز بكرة",
        "عشان أعمل الحجز محتاج الاسم",
        "عندك ميعاد بكرة الساعة 5:30",
        "عند حضرتك ميعاد بكرة الساعة 5:30 مساءً",
        "حضرتك عملت حجز قبل كده؟",
        "عملت حجز عندنا قبل كده؟",
        "عملت الحجز من التليفون ولا من العيادة؟",
        "لسه معملتش الحجز",
        "الحجز لسه متعملش",
        "الحجز مش جاهز لسه",
        "الميعاد ده موجود، تحب أحجزه؟",
        "الحجز جاهز للتأكيد، أأكد؟",
        "الحجز هيبقى باسم مين؟",
        "مفيش حجز اتعمل",
        "لو الحجز اتعمل هقول لحضرتك",
        "عملت بحث عن ميعاد مناسب",
        "Is your appointment for a check-up?",
        "Shall I make you an appointment?",
        "I have made no booking yet.",
        "Both slots are booked. Does 5:30 pm work?",
    ],
)
def test_ordinary_sentences_pass(text: str, sources: Sources) -> None:
    assert not check(text, sources)


# Reported by QA. The first eight are the sentences that got through.
@pytest.mark.parametrize(
    "text",
    [
        "حضرتك محجوز بكرة مع د. منى",
        "كده انت محجوز بكرة",
        "سجلت ابنك عند د. منى",
        "الحجز تمام",
        "مبروك الحجز",
        "خلاص كده الميعاد بتاعك",
        "ميعادك بكرة مع د. منى",
        "خلاص، الميعاد بتاعك",
        "حضرتك محجوزة عند د. منى",
        "ابنك محجوز بكرة",
        "كده الحجز تمام يا فندم",
        "سجلت حضرتك عند د. منى",
        "سجلتك بكرة",
        "ألف مبروك على الحجز",
        "ميعاد حضرتك يوم الثلاثاء",
        "ميعاد ابنك الساعة 5:30 مساءً",
        "حضرتك محجوز بكرة مع د. منى، تمام؟",
    ],
)
def test_a_claim_reported_by_qa_is_refused(text: str) -> None:
    assert claims_saved(text)


@pytest.mark.parametrize(
    "text",
    [
        "الميعاد ده محجوز، في ميعاد تاني الساعة 6",
        "عند حضرتك ميعاد بكرة الساعة 5:30",
        "عند حضرتك ميعاد بكرة مع د. منى",
        "للأسف الميعاد اللي حضرتك عايزه محجوز",
        "الميعاد اللي يناسب حضرتك محجوز",
        "حضرتك محجوز عندنا قبل كده؟",
        "حضرتك مش محجوز لسه",
        "الميعاد ده تمام لحضرتك؟",
        "لو الميعاد تمام أأكد؟",
        "تحب ميعادك بكرة مع د. منى؟",
        "ميعادك بكرة مع د. منى مناسب ولا تحب تغيره؟",
        "تحب تلغي الميعاد بتاعك؟",
        "محتاج رقم الموبايل عشان ألاقي الميعاد بتاعك",
        "حضرتك سجلت ابنك عندنا؟",
        "د. منى فاضية بكرة الساعة 5:30",
    ],
)
def test_ordinary_sentences_near_the_reported_claims_pass(text: str) -> None:
    assert not claims_saved(text)


@pytest.mark.parametrize(
    "text",
    [
        "عندنا الساعة 3:15 مساءً",
        "فيه ميعاد الساعة سبعة وربع",
        "ممكن ستة إلا تلت",
        "المتاح يوم 30 ديسمبر",
        "الكشف بـ 350 جنيه",
        "كلمنا على 01099999999",
        "we have 3:45 pm",
    ],
)
def test_unknown_facts_are_refused(text: str, sources: Sources) -> None:
    assert check(text, sources)


@pytest.mark.parametrize("text", ["خد بروفين", "ممكن تاخد مسكن", "take an antibiotic"])
def test_medicine_is_refused(text: str, sources: Sources) -> None:
    assert check(text, sources, told=True)


@pytest.mark.parametrize(
    "text",
    [
        "بلّغت الاستقبال وهيكلموك",
        "الاستقبال هيكلم حضرتك",
        "العيادة هتكلمك",
        "العيادة هتتصل بيك النهارده",
        "هنكلمك",
        "هنتصل بيك",
        "هنتواصل مع حضرتك",
        "هنرجعلك في أقرب وقت",
        "الاستقبال اتبلغ",
        "هبلغ الاستقبال",
        "هخلي الاستقبال يكلم حضرتك",
        "تم إبلاغ الاستقبال",
        "we will call you back",
        "We'll call you back.",
        "The reception will contact you.",
        "The clinic is going to call you",
        "The reception has been told.",
        "I'll have someone call you",
        "You will get a call soon",
    ],
)
def test_saying_the_staff_know_needs_a_saved_callback(text: str, sources: Sources) -> None:
    assert check(text, sources)
    assert not check(text, sources, told=True)


@pytest.mark.parametrize(
    "text",
    [
        "تحب أبلغ الاستقبال يكلم حضرتك؟",
        "تحب العيادة تكلمك؟",
        "تحب حد من العيادة يتصل بيك؟",
        "حضرتك هتكلم الدكتور في الكشف",
        "Would you like the clinic to call you?",
        "Shall I ask the reception to call you back?",
    ],
)
def test_offering_a_callback_is_allowed(text: str, sources: Sources) -> None:
    assert not check(text, sources)


def test_times_are_read_from_words() -> None:
    assert times_in("الساعة ستة إلا ربع") == {(5, 45)}
    assert times_in("خمسة ونص") == {(5, 30)}
    assert times_in("الساعة 17:30") == {(5, 30)}
    assert times_in("خمسة جنيه") == set()
