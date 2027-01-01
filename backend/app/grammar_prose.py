"""Spoken prose to text. Marks are commands ("comma", "next paragraph") and never end up as words. In language papers
(`strict`) nothing is added that the candidate did not say, and a word can be spelled letter by letter."""

import re

from .integrity import IntegrityViolation

# \0: no space here. \1: the next word starts a sentence. \2: the candidate asked for a capital here.
MARKS = [
    (r"(?:next|new) paragraph", "\0\n\n\0\1"),
    (r"(?:next|new) line", "\0\n\0\1"),
    (r"full[\s-]*stop", "\0.\1 "),
    (r"question mark", "\0?\1 "),
    (r"exclamation (?:mark|point)", "\0!\1 "),
    (r"semi[\s-]*colon", "\0; "),
    (r"colon", "\0: "),
    (r"comma", "\0, "),
    (r"open brackets?", " (\0"),
    (r"close brackets?", "\0) "),
    (r"open (?:inverted comm(?:as?|erce)|quotes?|quotation marks?)", " “\0"),  # "commerce": how it is often misheard
    (r"close (?:inverted comm(?:as?|erce)|quotes?|quotation marks?)", "\0” "),
    (r"hyphen", "\0-\0"),
    (r"dash", " – "),
    (r"apostrophe (?P<ending>s|t|re|ve|ll|d|m)\b", "\0'"),
    (r"apostrophe", "\0' "),
]
_GAP = r"[\s,.;:?!…-]+"  # recognition may punctuate inside a phrase: "question? Mark"
_PHRASES = "|".join(f"(?P<m{i}>{p.replace(' ', _GAP)})" for i, (p, _) in enumerate(MARKS))
# Nobody commands "the colon" or "a new line", so there the words are meant. "a full stop" stays a command: recognition
# splits names ("Priya" -> "Pri a"). "word comma" writes the word.
_ARTICLE = r"\b(?:[Tt]he|[Tt]his|[Ee]ach|[Ee]very)(?:\s+word)?\s+|\b[Aa]\s+(?=new\s)"
_MARK = re.compile(rf"(?P<lead>[\s,.;:?!…-]*+)(?:(?P<article>{_ARTICLE})|\b(?P<word>[Ww]ord){_GAP})?"
                   rf"(?P<phrase>(?i:\b(?:{_PHRASES})\b))(?P<trail>[,.;:?!…-]*)")
MARKS_ONLY = re.compile(rf"(?i:(?:(?:{re.sub(r'[?]P<[a-z0-9]+>', '?:', _PHRASES)})(?:{_GAP}|$))+)")
# "capital letter Ravi" or "capital R Ravi". "The capital I invested" and "use a capital letter" are ordinary words.
_CAPITAL = re.compile(rf"(?i)(?<!\ba )\bcapital(?: letter{_GAP}(?=\w)| ([b-hj-z]){_GAP}(?=\1)| ([ai]){_GAP}(?=\2)(?-i:(?=[AI])))")


def _write(m: re.Match) -> str:
    if m["article"]:
        return m[0]
    if m["word"]:
        return m["lead"] + m["phrase"] + m["trail"]
    mark = next(mark for i, (_, mark) in enumerate(MARKS) if m[f"m{i}"])
    return f"{mark}{m['ending'].lower()} " if m["ending"] else mark


def _strict_case(m: re.Match) -> str:
    asked, word = m[1], m[2]
    if sum(c.isupper() for c in word) < 2:  # "NCC" and "I" are only ever written this way; every other capital is the software's
        word = re.sub(r"^i(?=$|['’])", "I", word.lower())
    return word[0].upper() + word[1:] if asked else word


def essay_text(transcript: str, strict: bool = False) -> str:
    t = _CAPITAL.sub("\2", _MARK.sub(_write, transcript))
    if strict:
        t = re.sub(r"(\x02?)\b(\w[\w'’]*)", _strict_case, t)
    else:
        t = re.sub(r"(?:\x01([ \t\0\n]*)\x02?|\x02)(\w)", lambda m: (m[1] or "") + m[2].upper(), t)
    t = re.sub(r"[ \t]*\0[ \t]*", "", re.sub(r"[\x01\x02]", "", t))
    return re.sub(r" {2,}", " ", t).strip(" ")


def join_prose(existing: str, addition: str, strict: bool = False) -> str:
    if not strict and addition[:1] in tuple(".,;:?!") and existing[-1:] in tuple(".,;:?!"):
        existing = existing[:-1]  # the candidate's mark replaces the one the software had put there
    if not existing or existing.endswith(("\n", "(", "“", "-")) or addition[:1] in ".,?!;:)”-\n":
        return existing + addition
    return existing + " " + addition


# ---------------------------------------------------------------- "spell N E C E S S A R Y", "spell N for nest, E for egg"
# A recording that starts with "spell" is always letters. Later in a sentence it can be the ordinary word.
_SPELL = re.compile(r"(?i)(?<!the )(?<!\ba )(?<!word )\bspell\b[\s,.:;]*")
# How the names of letters come back from speech recognition.
_SOUNDS = dict(pair.split(":") for pair in "be:b bee:b see:c sea:c dee:d the:d ee:e eff:f gee:g jay:j kay:k okay:k el:l ell:l em:m en:n "
               "and:n oh:o pea:p pee:p queue:q cue:q are:r ess:s as:s tea:t tee:t you:u vee:v ex:x why:y zed:z zee:z eye:i aye:i".split())
_NATO = set("alpha alfa bravo charlie delta echo foxtrot golf hotel india juliet juliett kilo lima mike november oscar papa quebec "
            "romeo sierra tango uniform victor whiskey whisky xray yankee zulu".split())
# "H for hat": these words are recognised far better than single letters, even where the "for" is garbled ("off a rabbit").
SAMPLES = set("apple ant aeroplane ball bat boy bowl bombay bus bag banana cat cart card cow cup car dog doll donkey delhi duck drum egg "
               "elephant engine ear fish fan frog flag father goat girl grapes gun hat heart hen house horse ink inc india igloo ice jug joker "
               "jam jar kite king kangaroo lion lemon leaf lamp london monkey mango man moon mother nest nancy nose net orange "
               "owl ox onion parrot pen pot pencil queen rabbit rat rose ring sun sugar ship snake star tiger table tree umbrella "
               "uncle van violin vase watch window water xray xylophone xmas yellow yak yacht zebra zoo zip".split())
_FOR = re.compile(r"(?:for|four|4|\w4)$", re.I)
UNCLEAR = ("I could not make out the letters, so nothing was written. Please say a word for each letter, like H for hat, "
           "O for orange, M for mango, E for egg.")


def _letter(token: str) -> str | None:
    if token.isalpha() and (len(token) == 1 or token.isupper()):  # recognition joins letters: "REC E I V E"
        return token.lower()
    return _SOUNDS.get(token.lower())


def _samples(tokens: list[str]) -> list[str] | None:
    """The letters of "H for hat, double O for orange", if that is how the word was spelled. "capital" and "double" stay."""
    def is_sample(i: int) -> bool:
        if not 0 <= i < len(tokens) or tokens[i].isupper():
            return False
        w = tokens[i].lower()
        return w in SAMPLES or w.removesuffix("s") in SAMPLES or (
            i > 1 and bool(_FOR.match(tokens[i - 1])) and _letter(tokens[i - 2]) == w[0])

    # As heard: "Kat" for "cat", and "Enfonest" for "N for nest".
    tokens = [t if t.isupper() else "cat" if t.lower() == "kat" else
              next((w for w in SAMPLES if len(w) > 3 and t.lower().endswith(w)), t) for t in tokens]
    found = [i for i in range(len(tokens)) if is_sample(i)]
    # A letter without a word of its own, as in "S, E, P for pen".
    alone = [i for i, t in enumerate(tokens) if len(t) == 1 and t.isalpha() and not is_sample(i + 1)
             and not (i + 1 < len(tokens) and _FOR.match(tokens[i + 1]))]
    asked = [i for i, t in enumerate(tokens) if t.lower() in ("capital", "double") and i not in found]
    # Most letters come with their "for". "Spell checking uses a hash table" and "spell the name of the king" are sentences.
    if 2 * sum(bool(_FOR.match(t)) for t in tokens) <= len(found) or len(tokens) > 3 * len(found) + 1 + len(alone) + len(asked):
        return None
    return [tokens[i].lower() if i in asked else tokens[i][0].lower() for i in sorted(found + alone + asked)]


def _letters(said: str) -> str | None:
    """The word that was spelled, or None if any of it is not a letter."""
    said = re.sub(r"(?i)\bcapital letter\b", "capital", said.replace("x-ray", "xray").replace("X-ray", "xray"))
    tokens = re.findall(r"[\w'’]+", said)
    samples = _samples(tokens)
    word, capital, twice = "", False, False
    for t in samples or tokens:
        low = t.lower()
        if low in ("capital", "double"):
            capital, twice = capital or low == "capital", twice or low == "double"
            continue
        new = {"apostrophe": "'", "hyphen": "-"}.get(low) or _letter(t) or (low[0] if low in _NATO else None)
        if new is None:
            return None
        if twice:
            new = "w" if new == "u" and not samples else new[0] + new  # "double U for umbrella" is two of them
        word += new[0].upper() + new[1:] if capital else new
        capital = twice = False
    return word or None


def compose(transcript: str, strict: bool = False) -> tuple[str, list[str]]:
    """-> (the text to write, the words the candidate spelled letter by letter)."""
    if strict:  # a mark can only be said by its name, so the ones in the transcript are the software's. Numbers keep theirs.
        transcript = re.sub(r"(?<!\d)[.,:]|[.,:](?!\d)|[-–—](?!\d)|[?!…;()\"“”]", " ", transcript)
    m = _SPELL.search(transcript)
    if not m:
        return essay_text(re.sub(r"(?i)\bword (?=spell\b)", "", transcript), strict), []
    head, rest = transcript[:m.start()], transcript[m.end():]
    if capital := re.search(rf"(?i)\bcapital letter(?:{_GAP})?$", head):  # "capital letter, spell D for dog ..."
        head = head[:capital.start()]
    end = next((x for x in _MARK.finditer(rest) if not re.search(r"(?i)hyphen|apostrophe", x["phrase"])), None)
    said, tail = (rest[:end.start()], rest[end.start():]) if end else (rest, "")
    word = _letters(said)
    if word is None:
        tokens = re.findall(r"\w+", said)
        spelling = any(t.isupper() and t not in ("A", "I") for t in tokens) or (
            any(map(_FOR.match, tokens)) and any(t.lower() in SAMPLES for t in tokens))
        if tokens and (spelling or not head.strip()):
            raise IntegrityViolation(UNCLEAR if spelling else f"{UNCLEAR} To write the word spell itself, say: word spell.")
        return essay_text(transcript, strict), []
    if capital:
        word = word[0].upper() + word[1:]
    after, more = compose(tail, strict)
    return join_prose(join_prose(essay_text(head, strict), word, strict), after, strict), [word, *more]


# ---------------------------------------------------------------- reading aloud exactly what is written
_NAMES = {".": "full stop", ",": "comma", "?": "question mark", "!": "exclamation mark", ";": "semicolon", ":": "colon",
          "(": "open bracket", ")": "close bracket", "“": "open quotes", "”": "close quotes", '"': "quotes", "-": "hyphen", "–": "dash"}


_ALOUD = re.compile(r"(?P<lines>\n+)|(?P<words>(?i:\b(?:full stop|(?:semi)?colon|comma|question mark|exclamation mark|hyphen|dash|"
                    r"(?:next|new) (?:line|paragraph)|(?:open|close) (?:brackets?|quotes?))\b))|(?P<capital>\b(?!I\b)[A-Z](?=[a-z]|\b))|(?<!\d)[.,:-]|[.,:-](?!\d)|[?!;()“”\"–]")


def spoken(text: str) -> str:
    def name(m: re.Match) -> str:
        if m["words"]:
            return f", the word {m[0]}, "
        if m["capital"]:
            return f"capital {m[0]}"
        return f", {('new paragraph' if len(m[0]) > 1 else 'new line') if m['lines'] else _NAMES[m[0]]}, "

    return re.sub(r"(?:\s*,\s+)+", ", ", _ALOUD.sub(name, text)).strip(", ")


def spell_out(word: str) -> str:
    return ", ".join({"'": "apostrophe", "-": "hyphen"}.get(c) or (f"capital {c}" if c.isupper() else c.upper()) for c in word)
