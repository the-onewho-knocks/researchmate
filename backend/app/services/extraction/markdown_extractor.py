import re
from pathlib import Path

from app.core.errors import ExtractionError
from app.schemas.document import Block, ParsedDocument

from .base import Extractor
from .normalizer import clean_text

_HEADING = re.compile(r"^ {0,3}(#{1,6})(?:[ \t]+(.*?)|[ \t]*)$")
_FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")


class MarkdownExtractor(Extractor):
    def extract(self, path: Path) -> ParsedDocument:
        blocks: list[Block] = []
        paragraph: list[str] = []
        fence = ""

        def flush() -> None:
            text = clean_text(" ".join(paragraph))
            if text:
                blocks.append(Block(text=text))
            paragraph.clear()

        for line in path.read_text(encoding="utf-8-sig").splitlines():
            marker = _FENCE.match(line)
            if fence:
                if marker and marker[1].startswith(fence) and not marker[2].strip():
                    fence = ""
                continue
            if marker:
                flush()
                fence = marker[1]
                continue
            heading = _HEADING.match(line)
            if heading:
                flush()
                level = len(heading[1])
                kind = "title" if level == 1 and not blocks else "heading"
                text = clean_text(re.sub(r"(?:^|[ \t]+)#+[ \t]*$", "", heading[2] or ""))
                if text:
                    blocks.append(Block(text=text, kind=kind, level=level))
            elif not line.strip():
                flush()
            elif paragraph and re.fullmatch(r" {0,3}(=+|-+)[ \t]*", line):
                level = 1 if line.lstrip().startswith("=") else 2
                kind = "title" if level == 1 and not blocks else "heading"
                blocks.append(Block(text=clean_text(" ".join(paragraph)), kind=kind, level=level))
                paragraph.clear()
            else:
                paragraph.append(line.strip())

        flush()
        if not blocks:
            raise ExtractionError("The Markdown file contains no text.")
        return ParsedDocument(file_type="md", blocks=blocks)
