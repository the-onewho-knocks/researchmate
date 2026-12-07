"""Split known section headings that are glued to the body text."""
from app.schemas.document import Block, ParsedDocument

from .heading_rules import classify_heading, is_caps_heading, is_numbered_heading

_MAX_HEADING_WORDS = 8
_MAX_TITLE_CASE_WORDS = 6
_MIN_DELIMITED_BODY_WORDS = 6


def split_inline_headings(doc: ParsedDocument) -> ParsedDocument:
    """Turn ``III. METHODOLOGY Our research...`` into a heading block plus body.

    Used as a safety net when an extractor leaves a run-in heading in the same
    text block as the first paragraph. Splitting here keeps all downstream block
    indices consistent for the report and reading view.
    """
    blocks: list[Block] = []
    for b in doc.blocks:
        blocks.extend(_split_block(b))
    doc.blocks = blocks
    return doc


def _split_block(b: Block) -> list[Block]:
    if b.kind != "text":
        return [b]

    words = b.text.split()
    for k in range(min(_MAX_HEADING_WORDS, len(words) - 1), 0, -1):
        heading = " ".join(words[:k])
        rest = " ".join(words[k:])
        if not classify_heading(heading):
            continue
        if not _looks_like_heading(heading, rest):
            continue
        return [
            b.model_copy(update={"text": heading, "kind": "heading", "level": 1, "bold": True}),
            b.model_copy(update={"text": rest}),
        ]
    return [b]


def _looks_like_heading(heading: str, rest: str) -> bool:
    """Only split when the prefix is formatted like a heading.

    Title-case prose such as ``Results show that...`` must stay intact. A bare
    label like ``Results: ELVIRA properties`` is also not a heading, so a colon
    only counts when a real body sentence follows it.
    """
    if is_numbered_heading(heading) or is_caps_heading(heading):
        return True
    return (
        len(heading.split()) <= _MAX_TITLE_CASE_WORDS
        and heading.rstrip().endswith(":")
        and len(rest.split()) >= _MIN_DELIMITED_BODY_WORDS
    )
