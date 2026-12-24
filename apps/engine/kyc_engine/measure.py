"""How often the engine is wrong, measured on your own pictures. It prints numbers and keeps nothing.

    python -m kyc_engine.measure DIR

DIR/people/NAME/*.jpg   two or more pictures of each person, one of them their document
DIR/real/*.jpg          pictures taken live
DIR/fake/*.jpg          photographed prints, screens and masks

Only with pictures of people who agreed to this test. Delete them afterwards.
"""

import os
import sys
from itertools import combinations
from pathlib import Path

from .faces import BadImage, Faces, Image, decode
from .people import DIFFERENT, SAME, THRESHOLDS, People


def share(count: int, total: int) -> str:
    """With the highest rate that would still fit (95%, one-sided Wilson), because few pictures prove little."""
    if not total:
        return "nothing to measure"
    p, z = count / total, 1.645
    top = (p + z * z / (2 * total) + z * ((p * (1 - p) + z * z / (4 * total)) / total) ** 0.5) / (1 + z * z / total)
    return f"{count} of {total} = {p:.2%}, at most {top:.2%}"


def pictures(folder: Path) -> list[Image]:
    out = []
    for file in sorted(folder.glob("*")):
        try:
            out.append(decode(file.read_bytes()))
        except BadImage:
            print("not a picture:", file.name)
    return out


def measure(folder: Path, models: Path) -> None:
    people = People(models, Faces(models))
    known = [(p.name, i) for p in sorted((folder / "people").glob("*")) if p.is_dir() for i in pictures(p)]
    same: list[str] = []
    strangers: list[str] = []
    for (a, x), (b, y) in combinations(known, 2):
        (same if a == b else strangers).append(people.compare(x, y).verdict)
    print(f"Limits {THRESHOLDS}: same from {SAME}, different below {DIFFERENT}")
    print("False accept, strangers taken for one person: ", share(strangers.count("PASS"), len(strangers)))
    print("False reject, one person taken for two:       ", share(same.count("FAIL"), len(same)))
    print("One person, sent to a reviewer:               ", share(same.count("INCONCLUSIVE"), len(same)))
    for name, title in (("real", "Live pictures with a warning:                 "), ("fake", "Fakes without a warning:                      ")):
        codes = [people.genuine(i).codes for i in pictures(folder / name)]
        warned = sum("PRESENTATION_ATTACK_SUSPECTED" in c for c in codes)
        print(title, share(warned if name == "real" else len(codes) - warned, len(codes)))


if __name__ == "__main__":
    measure(Path(sys.argv[1]), Path(os.environ.get("ENGINE_MODELS", "/models")))
