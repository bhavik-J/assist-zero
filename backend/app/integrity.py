"""Word-level integrity: committed answer text may only contain words the student actually spoke."""

import re
from collections import Counter

from .dictionary import WORD_CHARS
from .grammar_code import NUMBERS

MAX_TRANSCRIPT = 2000
# \w alone splits Hindi/Kannada words at vowel signs; ZWNJ/ZWJ also sit inside Indic words.
WORD = re.compile(rf"[{WORD_CHARS}\u200c\u200d]+")


class IntegrityViolation(ValueError):
    pass


def normalise(transcript: str) -> str:
    t = " ".join(transcript.split())
    if not t:
        raise IntegrityViolation("Nothing was heard.")
    if len(t) > MAX_TRANSCRIPT:
        raise IntegrityViolation(f"That was too long to record at once (over {MAX_TRANSCRIPT} characters). Please dictate in shorter parts.")
    return t


def words(text: str) -> list[str]:
    """Comparable word list: casefolded, number words -> digits, identifiers split on '_'."""
    out = []
    for w in WORD.findall(text.casefold()):
        out.extend(NUMBERS.get(p, p) for p in w.split("_") if p)
    return out


def check(old: str, new: str, *sources: str) -> None:
    """Every word the change adds to an answer must come from the candidate's own speech (sources).
    Digits are exempt because the grammars turn spoken number words into digits."""
    extra = Counter(words(new)) - Counter(words(old)) - Counter(w for s in sources for w in words(s))
    bad = sorted(w for w in extra if not w.isdigit())
    if bad:
        raise IntegrityViolation("Integrity check failed: the change contained words the candidate did not say "
                                 f"({', '.join(bad[:5])}). Nothing was changed.")


def find_verbatim(fragment: str, transcript: str) -> str | None:
    """Return the transcript slice whose words equal the fragment's words (contiguous), else None."""
    frag = words(fragment)
    if not frag:
        return None
    spans = [(m.start(), m.end(), m.group().casefold()) for m in WORD.finditer(transcript)]
    toks = [NUMBERS.get(s, s) for *_, s in spans]
    for i in range(len(toks) - len(frag) + 1):
        if toks[i:i + len(frag)] == frag:
            return transcript[spans[i][0]:spans[i + len(frag) - 1][1]]
    return None
