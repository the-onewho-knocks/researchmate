"""backend/tests/test_section_identifier.py"""
from app.schemas.document import Block, ParsedDocument
from app.services.extraction.docx_extractor import DocxExtractor
from app.services.extraction.latex_extractor import LatexExtractor
from app.services.extraction.normalizer import normalize
from app.services.extraction.pdf_extractor import PdfExtractor
from app.services.sections.heading_rules import classify_heading
from app.services.sections.identifier import identify_sections
from app.services.sections.inline_headings import split_inline_headings

CORE = {"introduction", "methods", "results", "conclusion", "references"}


def test_heading_synonyms_and_numbering():
    assert classify_heading("I. INTRODUCTION") == ("introduction",)
    assert classify_heading("III. METHODOLOGY") == ("methods",)
    assert classify_heading("2.1 Related Work") == ("related_work",)
    assert classify_heading("Literature Review") == ("related_work",)
    assert classify_heading("REFERENCES") == ("references",)
    assert classify_heading("Results and Discussion") == ("results", "discussion")


def test_smallcaps_headings_are_repaired():
    assert classify_heading("II. R ELATED W ORK") == ("related_work",)


def test_unknown_headings_are_not_sections():
    assert classify_heading("A. Guidelines and the STRaWBERRY framework") == ()
    assert classify_heading("B. Evaluation of STRaWBERRY-LLM") == ()


def test_result_heading_synonyms():
    assert classify_heading("B. Implementation Results") == ("results",)
    assert classify_heading("Evaluation Results") == ("results",)
    assert classify_heading("Empirical Study") == ("results",)
    assert classify_heading("Performance Evaluation") == ("results",)
    assert classify_heading("Implementation") == ()


def test_latex_sections(tex_file):
    smap = identify_sections(normalize(LatexExtractor().extract(tex_file)))
    assert (CORE | {"abstract", "related_work", "discussion", "title"}) <= set(smap.spans)
    assert not smap.low_confidence


def test_docx_sections(docx_file):
    smap = identify_sections(normalize(DocxExtractor().extract(docx_file)))
    assert (CORE | {"abstract", "title"}) <= set(smap.spans)


def test_pdf_sections_from_layout(pdf_file):
    doc = normalize(PdfExtractor().extract(pdf_file))
    smap = identify_sections(doc)
    assert CORE <= set(smap.spans)
    assert "Label-Free" in smap.text("title", doc)


def test_results_and_discussion_share_one_span():
    blocks = []
    for head, body in [
        ("Introduction", "Some introduction text."),
        ("Methods", "Some methods text."),
        ("Results and Discussion", "Results and their discussion."),
        ("Conclusion", "Some conclusion text."),
        ("References", "[1] A. Author, Journal, 2020."),
    ]:
        blocks.append(Block(text=head, kind="heading", level=1))
        blocks.append(Block(text=body))
    smap = identify_sections(ParsedDocument(file_type="tex", blocks=blocks))
    assert smap.spans["results"].start == smap.spans["discussion"].start
    assert smap.spans["results"].end == smap.spans["discussion"].end


def test_document_without_headings_is_flagged_low_confidence():
    blocks = [Block(text="Just a paragraph of text that has no headings at all. " * 3) for _ in range(3)]
    smap = identify_sections(ParsedDocument(file_type="docx", blocks=blocks))
    assert smap.low_confidence
    assert smap.notes


def test_inline_headings_glued_to_body_are_detected():
    blocks = [
        Block(text="I. INTRODUCTION", kind="heading", level=1),
        Block(text="Opening paragraph."),
        Block(text="II. RELATED WORK Structured guidelines and checklists are important."),
        Block(text="More related work."),
        Block(text="III. METHODOLOGY Our research methodology is two-fold."),
        Block(text="We describe the procedure."),
        Block(text="IV. RESULTS The results are good."),
        Block(text="Results body."),
        Block(text="V. CONCLUSION We conclude."),
        Block(text="Conclusion body."),
        Block(text="REFERENCES [1] A. Author, Journal, 2020."),
    ]
    doc = ParsedDocument(file_type="pdf", blocks=blocks)
    smap = identify_sections(doc)

    assert {"introduction", "related_work", "methods", "results", "conclusion", "references"} <= set(smap.spans)
    assert smap.spans["introduction"].end <= smap.spans["related_work"].start
    assert smap.spans["related_work"].end <= smap.spans["methods"].start
    assert "Our research methodology is two-fold." in smap.text("methods", doc)


def test_inline_heading_split_does_not_cut_ordinary_prose():
    doc = ParsedDocument(
        file_type="pdf",
        blocks=[
            Block(text="Results show that the method works well."),
            Block(text="1. End-to-End Integration: Existing systems address individual components."),
            Block(text="Results: ELVIRA properties"),
            Block(text="Discussion: REFLOW components"),
            Block(text="9) Bibliography – guidelines and YEAR checklist: The list of cited work."),
        ],
    )
    split_inline_headings(doc)
    assert [b.kind for b in doc.blocks] == ["text"] * 5
    assert doc.blocks[0].text.startswith("Results show")
    assert doc.blocks[1].text.startswith("1. End-to-End")
    assert doc.blocks[2].text == "Results: ELVIRA properties"
    assert doc.blocks[3].text == "Discussion: REFLOW components"
    assert doc.blocks[4].text.startswith("9) Bibliography")


def test_inline_heading_split_keeps_a_real_run_in_heading():
    doc = ParsedDocument(
        file_type="pdf",
        blocks=[Block(text="Methods: We used a dataset of 100 samples and trained for 10 epochs.")],
    )
    split_inline_headings(doc)
    assert [b.kind for b in doc.blocks] == ["heading", "text"]
    assert doc.blocks[0].text == "Methods:"
    assert doc.blocks[1].text.startswith("We used a dataset")


def test_results_start_at_implementation_results_subheading():
    blocks = [
        Block(text="Introduction", kind="heading", level=1),
        Block(text="Intro body."),
        Block(text="Methods", kind="heading", level=1),
        Block(text="Method body."),
        Block(text="IV. IMPLEMENTATION"),
        Block(text="A. Implementation Setting"),
        Block(text="The system used Python 3.12."),
        Block(text="B. Implementation Results"),
        Block(text="Table 1 presents the generated script."),
        Block(text="Discussion", kind="heading", level=1),
        Block(text="Discussion body."),
        Block(text="Conclusion", kind="heading", level=1),
        Block(text="Conclusion body."),
    ]
    doc = ParsedDocument(file_type="pdf", blocks=blocks)
    smap = identify_sections(doc)

    results = smap.spans["results"]
    assert results.heading == "B. Implementation Results"
    assert "Table 1 presents the generated script." in smap.text("results", doc)
    assert smap.spans["methods"].end <= results.start
