"""backend/app/services/extraction/pdf_extractor.py"""
from pathlib import Path

import fitz  # PyMuPDF

from app.core.errors import CorruptFileError, ExtractionError, FileTooLargeError
from app.schemas.document import Block, ParsedDocument
from app.services.sections.heading_rules import classify_heading, is_caps_heading, is_numbered_heading

from .base import Extractor
from .normalizer import join_lines

_MAX_HEADING_WORDS = 8


class PdfExtractor(Extractor):
    def __init__(self, max_pages: int = 60):
        self.max_pages = max_pages

    def extract(self, path: Path) -> ParsedDocument:
        try:
            pdf = fitz.open(str(path))
        except Exception as exc:
            raise CorruptFileError(f"Could not open the PDF: {exc}") from exc

        try:
            if pdf.needs_pass:
                raise CorruptFileError("The PDF is password protected.")
            page_count = pdf.page_count
            if page_count > self.max_pages:
                raise FileTooLargeError(f"The PDF has {page_count} pages (limit {self.max_pages}).")

            blocks: list[Block] = []
            n_images = 0
            for pno, page in enumerate(pdf, start=1):
                width, height = page.rect.width, page.rect.height
                items = []
                for raw in page.get_text("dict")["blocks"]:
                    if raw.get("type") != 0:      # 0 = text block
                        continue
                    blks = self._to_blocks(raw, pno, height)
                    if blks:
                        x0, y0, x1, y1 = raw["bbox"]
                        items.extend((x0, y0, x1, y1, blk) for blk in blks)
                blocks.extend(_order(items, width))
                n_images += len(page.get_images(full=False))
        finally:
            pdf.close()

        if not blocks:
            raise ExtractionError("No extractable text found. Scanned PDFs need OCR first.")
        return ParsedDocument(
            file_type="pdf", blocks=blocks, num_pages=page_count, meta={"n_images": n_images}
        )

    @staticmethod
    def _to_blocks(raw: dict, page_no: int, page_height: float) -> list[Block]:
        """Split a PyMuPDF text block at section-heading lines.

        PyMuPDF often groups a heading line and the following paragraph into one
        raw block. Joining those lines blindly hides the heading, so emit each
        recognised heading as its own block before the body is joined.
        """
        out: list[Block] = []
        body_lines: list[str] = []
        body_spans: list[dict] = []

        def flush_body() -> None:
            nonlocal body_lines, body_spans
            if body_lines:
                blk = _make_block(body_lines, body_spans, page_no, page_height)
                if blk:
                    out.append(blk)
            body_lines, body_spans = [], []

        for ln in raw.get("lines", []):
            if ln.get("dir", (1.0, 0.0))[0] < 0.9:   # skip rotated text (side watermarks)
                continue
            text = "".join(s.get("text", "") for s in ln.get("spans", []))
            if not text.strip():
                continue
            if _is_section_heading(text):
                flush_body()
                heading = _make_block([text], [ln], page_no, page_height, kind="heading", level=1)
                if heading:
                    out.append(heading)
            else:
                body_lines.append(text)
                body_spans.append(ln)

        flush_body()
        return out


def _is_section_heading(text: str) -> bool:
    line = text.strip()
    if not line or line.endswith((",", ";")):
        return False
    if len(line.split()) > _MAX_HEADING_WORDS:
        return False
    # Require heading formatting, not just a known word: body lines such as
    # "results" or "system" must not become section breaks.
    if not (is_numbered_heading(line) or is_caps_heading(line)):
        return False
    return bool(classify_heading(line))


def _make_block(
    line_texts: list[str],
    lines: list[dict],
    page_no: int,
    page_height: float,
    *,
    kind: str = "text",
    level: int | None = None,
) -> Block | None:
    text = join_lines(line_texts)
    if not text:
        return None

    weighted_size = 0.0
    bold_chars = 0
    total = 0
    for ln in lines:
        for s in ln.get("spans", []):
            n = len(s.get("text", "").strip())
            if n == 0:
                continue
            total += n
            weighted_size += s.get("size", 0.0) * n
            if (s.get("flags", 0) & 16) or "bold" in s.get("font", "").lower():
                bold_chars += n

    y = min((ln["bbox"][1] for ln in lines if ln.get("bbox")), default=None)
    return Block(
        text=text,
        page=page_no,
        size=round(weighted_size / total, 2) if total else None,
        bold=bold_chars / total > 0.6 if total else False,
        ypos=y / page_height if y is not None and page_height else None,
        kind=kind,
        level=level,
    )


def _order(items: list, page_width: float) -> list[Block]:
    """Reading order for one- and two-column pages.

    Full-width blocks split the page into bands; inside a band the left column
    is read before the right column.
    """
    items.sort(key=lambda t: (t[1], t[0]))
    out: list = []
    band: list = []

    def flush() -> None:
        left = sorted((t for t in band if (t[0] + t[2]) / 2 < page_width / 2), key=lambda t: t[1])
        right = sorted((t for t in band if (t[0] + t[2]) / 2 >= page_width / 2), key=lambda t: t[1])
        out.extend(left + right)
        band.clear()

    for t in items:
        if t[2] - t[0] > 0.6 * page_width:
            flush()
            out.append(t)
        else:
            band.append(t)
    flush()
    return [t[4] for t in out]
