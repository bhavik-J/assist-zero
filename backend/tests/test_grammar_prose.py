import time

import pytest

from app.grammar_prose import compose, essay_text, join_prose, spell_out, spoken
from app.integrity import IntegrityViolation


@pytest.mark.parametrize("said,written", [
    ("he was tired comma but he kept walking full stop next line", "he was tired, but he kept walking.\n"),
    ("he left full stop next paragraph she stayed full stop", "he left.\n\nShe stayed."),
    ("new paragraph the end", "\n\nThe end"),
    ("bring rice comma salt semicolon and water colon a lot", "bring rice, salt; and water: a lot"),
    ("open bracket see page 4 close bracket", "(see page 4)"),
    ("open quotes where are you question mark close quotes she asked", "“where are you?” she asked"),
    ("open inverted commas help close inverted commas he shouted exclamation mark", "“help” he shouted!"),
    ("it was a well hyphen known story dash everyone knew it", "it was a well-known story – everyone knew it"),
    ("the dog apostrophe s tail and the dogs apostrophe tails", "the dog's tail and the dogs' tails"),
    # as speech recognition writes them
    ("The war ended in 1945, full stop next paragraph, the treaty came later full-stop.", "The war ended in 1945.\n\nThe treaty came later."),
    ("Open quotes, where are you going question? Mark. Close quotes she asked full stop.", "“where are you going?” she asked."),
    ("Open inverted commerce, help me close inverted commerce, he shouted exclamation mark.", "“help me” he shouted!"),
    ("He was tired. Comma, but he kept walking.", "He was tired, but he kept walking."),
    ("It was a well-hyphen-known story dash, everyone knew it full stop.", "It was a well-known story – everyone knew it."),
    ("The dog apostrophe S-tail was long full-stop.", "The dog's tail was long."),
    ("Capital Letter, the next morning capital letter, Ravi went to Capital Letter Deli full stop.", "The next morning Ravi went to Deli."),
    ("Capital R. Ravi went to Capital D. Delhi full stop.", "Ravi went to Delhi."),
])
def test_marks_are_commands_never_words(said, written):
    assert essay_text(said) == written


@pytest.mark.parametrize("text", [
    "he had a pain in the colon", "as the next line says", "The word comma is Greek", "every new paragraph needs a topic",
    "a new line of products",  # nobody commands "the colon"
    "The capital I invested is gone", "use a capital letter for names", "the capital and its bank",
    "the period of a pendulum", "a commander of the colonial army on the dashboard", "at 10:30 it cost 1.5 rupees",
    "It is a heap. It is fast, too.",  # what recognition punctuates by itself stays, in normal subjects
])
def test_other_words_stay_words(text):
    assert essay_text(text) == text


def test_a_mark_after_a_is_a_command():
    assert essay_text("Vitamin A full stop") == "Vitamin A."
    assert essay_text("Her name is Pri a full stop") == "Her name is Pri a."  # how "Priya" can come back


def test_word_in_front_writes_the_word():
    assert essay_text("word colon cancer is common full stop") == "colon cancer is common."
    assert essay_text("put a word comma after each name") == "put a comma after each name"


@pytest.mark.parametrize("existing,addition,joined", [
    ("he left", ".", "he left."), ("he left.", "She stayed.", "he left. She stayed."), ("“", "where", "“where"),
    ("well-", "known", "well-known"), ("well", "-known", "well-known"), ("see", "(page 4)", "see (page 4)"),
    ("done", "”", "done”"), ("a story –", "everyone", "a story – everyone"), ("", "First", "First"), ("end.\n\n", "Next", "end.\n\nNext"),
])
def test_recordings_join_like_one_text(existing, addition, joined):
    assert join_prose(existing, addition) == joined


def test_odd_input_is_quick():
    start = time.perf_counter()
    for text in ("," * 2000, "- " * 1000, "word " * 400, "next " * 400, "capital " * 250, "spell " * 330, "a for " * 330):
        for strict in (False, True):
            try:
                compose(text, strict)
            except IntegrityViolation:
                pass
    assert time.perf_counter() - start < 1


# ---------------------------------------------------------------- language papers: nothing the candidate did not say
@pytest.mark.parametrize("said,written", [
    ("capital letter the next morning capital letter ravi went to capital letter delhi full stop", "The next morning Ravi went to Delhi."),
    ("Capital R Ravi went to Capital D Delhi", "Ravi went to Delhi"),
    ("Ravi went to Delhi full stop She stayed", "ravi went to delhi. she stayed"),  # capitals nobody asked for
    ("so i said I'm late", "so I said I'm late"), ("the NCC camp", "the NCC camp"),  # only ever written this way
    ("Ravi went the capital letter Delhi", "ravi went the Delhi"),  # "to" is easily misheard: still a command
    ("capital letters are big", "capital letters are big"), ("Delhi is the capital of India", "delhi is the capital of india"),
    ("the capital I invested", "the capital I invested"), ("use a capital letter for names", "use a capital letter for names"),
    ("Capital A Anand met Capital I. Indira", "Anand met Indira"),
])
def test_language_papers_have_only_the_capitals_that_were_said(said, written):
    assert compose(said, strict=True) == (written, [])


@pytest.mark.parametrize("heard,written", [
    ("Last summer, my family went to the hills. It was cold; we didn't mind.", "last summer my family went to the hills it was cold we didn't mind"),
    ("It was fun full stop.", "it was fun."), ("It was fun. Full stop.", "it was fun."), ("He said comma, open quotes, hello, close quotes.", "he said, “hello”"),
    ('The well-known (and true) story: "Emma"...', "the well known and true story emma"), ("It cost 2.5 rupees, in 1947.", "it cost 2.5 rupees in 1947"),
    ("From 1939–1945 – at 10:30 – it was -5 degrees.", "from 1939–1945 at 10:30 it was -5 degrees"),
])
def test_language_papers_have_only_the_marks_that_were_said(heard, written):
    """Speech recognition can add punctuation by itself. It must not look like the candidate's."""
    assert compose(heard, strict=True) == (written, [])


@pytest.mark.parametrize("said,text,word", [
    ("spell N E C E S S A R Y", "necessary", "necessary"),
    ("Spell. NEC ESS ARY.", "necessary", "necessary"), ("spell rec-E-I-V-E", None, None),
    ("it is spell REC-E-I-V-E.", "it is receive", "receive"),
    ("spell s e p e r a t e full stop next line", "seperate.\n", "seperate"),  # the candidate's own mistake stays
    ("spell N for Nancy, E for elephant, D for tiger", "net", "net"),  # the word decides, letters are easily misheard
    ("spell C for Chennai", "c", "c"), ("spell s e p for pen a r a t for tiger e", "separate", "separate"),
    ("spell INK", "ink", "ink"), ("spell STAR FISH", "starfish", "starfish"), ("spell the EFINIT ELY", "definitely", "definitely"),
    ("spell november echo charlie", "nec", "nec"), ("spell be oh why", "boy", "boy"),
    ("spell capital R A V I", "Ravi", "Ravi"), ("spell b a double l", "ball", "ball"),
    ("spell capital D for dog E for egg L for lion H for hat I for ink", "Delhi", "Delhi"),
    ("spell capital letter R for rabbit A for apple V for van I for ink", "Ravi", "Ravi"),
    ("Capital letter, spell D for dog, E for egg, L for lion, H for hat, I for ink.", "Delhi", "Delhi"),
    ("he went to capital letter spell D E L H I full stop", "he went to Delhi.", "Delhi"),
    ("spell capital M for man C for cat capital D for dog", "McD", "McD"), ("spell B for ball double O for orange K for kite", "book", "book"),
    ("spell V for van A for apple C for cat double U for umbrella M for mango", "vacuum", "vacuum"),
    ("spell o apostrophe c l o c k", "o'clock", "o'clock"), ("spell w e l l hyphen k n o w n", "well-known", "well-known"),
])
def test_a_word_can_be_spelled_letter_by_letter(said, text, word):
    if text is None:
        with pytest.raises(IntegrityViolation):
            compose(said, strict=True)
    else:
        assert compose(said, strict=True) == (text, [word])


# What recognition really wrote for "Spell. N for nest, E for egg, ...": the "for" is garbled, the words are right.
@pytest.mark.parametrize("heard,word", [
    ("Spell N for nest if for eggs if a cat if for egg S for sun S for sun a for apple offer rabbit wife for yellow", "necessary"),
    ("Spell N for nest e4 egg see for cart e for egg as for sun S for sun a for apple a for rabbit why for yellow", "necessary"),
    ("Spell beef of ball ee for egg a for apple euphor umbrella tea for tiger I for ink F for fish euphor umbrella alpha lion", "beautiful"),
    ("Spell off a rabbit e for egg see for cat ee for egg either ink e for van e for egg", "receive"),
    ("Spell safer card a for apple tea for tiger", "cat"),
    ("spell key for kite and for nest O for Orange W for watch Alpha Lion E for egg D for Dog G for goat E for egg", "knowledge"),
    ("spell a for rabbit each for heart why for yellow T for Tiger H for heart M for mango", "rhythm"),
    ("Spell S for Sun Eefer Egg Pea for Pen a for Apple Arphor rabbit a for Apple T for Tiger EFAR egg", "separate"),
])
def test_a_word_for_each_letter_survives_mishearing(heard, word):
    assert compose(heard, strict=True) == (word, [word])


@pytest.mark.parametrize("said", ["spell FRI event", "spell necessary", "Spell. Beile UTIFUL.", "Spell Fr I Env",
                                  "Spell devogad of an apple diva diger", "it is spell devogad for apple diva diger", "it is spell FRI event"])
def test_unclear_letters_write_nothing(said):
    with pytest.raises(IntegrityViolation, match="H for hat"):
        compose(said, strict=True)


def test_a_sentence_that_begins_with_spell_is_no_spelled_word():
    """Regression: "king" in "checking", "a" and "table" became the word "kat"."""
    with pytest.raises(IntegrityViolation, match="say: word spell"):
        compose("Spell checking uses a hash table")
    assert compose("word spell checking uses a hash table") == ("spell checking uses a hash table", [])


@pytest.mark.parametrize("said,text", [
    ("word spell check should not be used", "spell check should not be used"), ("a spell of rain", "a spell of rain"),
    ("they can spell", "they can spell"), ("they can spell cat dog and king", "they can spell cat dog and king"), ("can you spell a cat", "can you spell a cat"),
    ("a program that can spell the name of the king", "a program that can spell the name of the king"),
])
def test_spell_can_also_be_an_ordinary_word(said, text):
    assert compose(said, strict=True) == (text, [])


def test_reading_exactly_what_is_written():
    assert spoken("he was tired, but Ravi kept walking.\n\n“Help!” (10:30)") == \
        "he was tired, comma, but capital Ravi kept walking, full stop, new paragraph, open quotes, capital Help, exclamation mark, " \
        "close quotes, open bracket, 10:30, close bracket"
    assert spoken("I saw a well-known man\nA dog") == "I saw a well, hyphen, known man, new line, capital A dog"
    assert spoken("a pain in the colon: a full stop") == "a pain in the, the word colon, colon, a, the word full stop"
    assert spell_out("O'Neil") == "capital O, apostrophe, capital N, E, I, L"
