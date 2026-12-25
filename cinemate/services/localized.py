"""Text of a movie in the language of the page (overview, tagline)."""

from typing import Literal

TextLang = Literal["en", "ru"]


def _clean(value: str | None) -> str | None:
    return value.strip() if value and value.strip() else None


def pick_text(
    english: str | None, russian: str | None, language: str
) -> tuple[str | None, TextLang | None]:
    """``(text, language of the text)`` for a page in ``language``.

    The English page shows only English text (``(None, None)`` when there is none). The Russian
    page shows Russian text, or the English one when Russian is missing; the caller marks it
    ``lang="en"`` when the returned language differs from the page.
    """
    en, ru = _clean(english), _clean(russian)
    if language == "ru":
        if ru:
            return ru, "ru"
        return (en, "en") if en else (None, None)
    return (en, "en") if en else (None, None)
