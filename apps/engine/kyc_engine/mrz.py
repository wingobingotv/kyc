"""The machine-readable lines of passports and cards (ICAO 9303). Pure functions."""

import re
from dataclasses import dataclass
from datetime import date

# What text recognition confuses, by what the position can hold.
TO_DIGIT = str.maketrans("OQDILZSBG", "000112586")
TO_LETTER = str.maketrans("01258", "OIZSB")
# Number, its check digit, nationality, birth, check, sex, expiry, check. The same in passports (TD3) and TD2 cards.
SECOND = re.compile(r"^(.{9})(.)(.{3})(.{6})(.)(.)(.{6})(.)(.*)$")
CARD_SECOND = re.compile(r"^(.{6})(.)(.)(.{6})(.)(.{3})(.*)$")


@dataclass(frozen=True)
class Mrz:
    kind: str
    issuer: str
    full_name: str
    document_number: str
    date_of_birth: str | None
    expiry_date: str | None
    # Which of number, birth, expiry failed their check digit.
    failed: tuple[str, ...]


def check_digit(value: str) -> str:
    total = 0
    for i, c in enumerate(value):
        n = int(c) if c.isdigit() else 0 if c == "<" else ord(c) - 55
        total += n * (7, 3, 1)[i % 3]
    return str(total % 10)


def clean(line: str) -> str:
    return re.sub(r"[^A-Z0-9<]", "", line.upper().replace("«", "<<").replace("‹", "<"))


def _names(text: str) -> str:
    surname, _, given = text.translate(TO_LETTER).partition("<<")
    return " ".join(f"{given.split('<<')[0]}<{surname}".replace("<", " ").split())


def _date(value: str, today: date, future: bool) -> str | None:
    if not value.isdigit():
        return None
    year = 2000 + int(value[:2])
    if not future and year > today.year:
        year -= 100
    try:
        return date(year, int(value[2:4]), int(value[4:6])).isoformat()
    except ValueError:
        return None


def _build(kind: str, issuer: str, names: str, number: tuple[str, str], birth: tuple[str, str], expiry: tuple[str, str], today: date) -> Mrz:
    b, e = birth[0].translate(TO_DIGIT), expiry[0].translate(TO_DIGIT)
    checks = {"document_number": number, "date_of_birth": (b, birth[1]), "expiry_date": (e, expiry[1])}
    failed = tuple(name for name, (value, digit) in checks.items() if check_digit(value) != digit.translate(TO_DIGIT))
    return Mrz(kind, issuer.translate(TO_LETTER).replace("<", ""), _names(names), number[0].replace("<", ""), _date(b, today, False), _date(e, today, True), failed)


def _number(value: str, digit: str) -> str:
    """O and 0 look alike, and a number may hold both. The check digit says which reading is right; nothing else may change it."""
    want = digit.translate(TO_DIGIT)
    if check_digit(value) == want:
        return value
    spots = [i for i, c in enumerate(value) if c in "O0"][:6]
    for mask in range(1, 1 << len(spots)):
        chars = list(value)
        for bit, i in enumerate(spots):
            if mask >> bit & 1:
                chars[i] = "0" if chars[i] == "O" else "O"
        if check_digit("".join(chars)) == want:
            return "".join(chars)
    return value


def parse(lines: list[str], today: date) -> Mrz | None:
    """Looks for the block in lines from top to bottom. None when there is none; a wrong check digit is reported, not hidden."""
    rows = [r for r in map(clean, lines) if len(r) >= 24]
    for i, row in enumerate(rows):
        after = rows[i + 1 : i + 3]
        if re.match(r"^[PV][A-Z<]", row) and "<<" in row and after and (m := SECOND.match(after[0])):
            number = _number(m[1], m[2])
            return _build("TD3" if max(len(row), len(after[0])) > 40 else "TD2", row[2:5], row[5:], (number, m[2]), (m[4], m[5]), (m[7], m[8]), today)
        if not re.match(r"^[ACI][A-Z0-9<]", row):
            continue
        if len(after) == 2 and "<" in after[1] and (m := CARD_SECOND.match(after[0])) and re.match(r"^[0-9OQDILZSBG]{7}", after[0]):
            number, digit, rest = row[5:14], row[14:15], row[15:]
            if digit == "<" and (long := rest.split("<")[0]):
                # A number of more than nine characters goes on in the next field, with its check digit last.
                number, digit = number + long[:-1], long[-1]
            return _build("TD1", row[2:5], after[1], (_number(number, digit), digit), (m[1], m[2]), (m[4], m[5]), today)
        if after and "<<" in row and (m := SECOND.match(after[0])):
            return _build("TD2", row[2:5], row[5:], (_number(m[1], m[2]), m[2]), (m[4], m[5]), (m[7], m[8]), today)
    return None
