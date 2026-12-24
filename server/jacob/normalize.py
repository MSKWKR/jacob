import re
import unicodedata

# Explicit class because Python's \s and JavaScript's \s differ; the app uses the same one.
_WHITESPACE = re.compile(
    r"[\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+"
)


def normalize(item: str) -> str:
    # Lowercasing can leave a composable pair (J + caron), so NFKC runs again to stay idempotent.
    folded = unicodedata.normalize("NFKC", unicodedata.normalize("NFKC", item).lower())
    return _WHITESPACE.sub(" ", folded).strip(" ")
