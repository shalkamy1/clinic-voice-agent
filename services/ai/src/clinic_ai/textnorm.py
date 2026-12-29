"""One spelling for the many ways people type Arabic, used only for matching."""

import re
import unicodedata

_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")
_LETTERS = str.maketrans("أإآٱىةؤئ", "اااايهوي", "ـ")
# "معاد" and "ميعاد" are one word. "المعادي" is a part of Cairo, and "معادش" means "no longer".
_APPOINTMENT = re.compile(r"(?<!\w)([وفبلك]{0,2}(?:ال|ل)?)معاد(?=(?:ك|كم|ه|ها|هم|نا|ين)?(?!\w)|ي(?!\w))")
_MAADI = re.compile(r"(?<!\w)([وفب]?ال|لل)ميعادي(?!\w)")


def latin_digits(text: str) -> str:
    return text.translate(_DIGITS)


def clean(text: str) -> str:
    """Remove U+0000 and characters that cannot be seen, and trim."""
    kept = (c for c in text if c in "\n\t" or unicodedata.category(c) not in {"Cc", "Cf", "Cs"})
    return "".join(kept).strip()


def normalize(text: str) -> str:
    """Letters unified, marks and punctuation removed, `:` kept inside times, single spaces."""
    text = latin_digits(clean(text).lower()).translate(_LETTERS)
    text = "".join(c for c in unicodedata.normalize("NFC", text) if unicodedata.category(c) != "Mn")
    text = (
        re.sub(r"(.)\1{2,}", r"\1", text)
        if not re.search(r"\d", text)
        else re.sub(r"([^\d\s])\1{2,}", r"\1", text)
    )
    text = text.replace("’", "'")
    text = re.sub(r"(?<!\d):|:(?!\d)|[^\w\s:']|_", " ", text)
    text = _MAADI.sub(r"\1معادي", _APPOINTMENT.sub(r"\1ميعاد", text))
    return re.sub(r"\s+", " ", text).strip()


def cut(text: str, limit: int) -> str:
    """Keep the start. Limits count Unicode characters, as the API does."""
    return text[:limit]


def has_arabic(text: str) -> bool:
    return re.search(r"[\u0621-\u064A]", text) is not None
