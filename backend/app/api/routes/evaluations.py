"""backend/app/api/routes/evaluations.py"""
from fastapi import APIRouter, Depends, HTTPException
from fastapi.concurrency import run_in_threadpool

from app.api.deps import get_services
from app.core.errors import DocumentNotFoundError, LLMError, RateLimitError
from app.schemas.compare import CompareRequest, Comparison
from app.schemas.report import EvaluationReport
from app.schemas.upload import EvaluationRequest
from app.services.cache.result_cache import file_sha256
from app.services.llm.paper_assistant import SYSTEM as PAPER_ASSISTANT_SYSTEM, PaperQuestion, build_paper_prompt
from app.services.orchestrator.pipeline import evaluate_file
from app.services.report.compare import compare_reports

router = APIRouter(prefix="/evaluations", tags=["evaluations"])


@router.post("", response_model=EvaluationReport)
async def create_evaluation(req: EvaluationRequest, svc=Depends(get_services)):
    path, file_type = svc.storage.path_for(req.document_id)
    s = svc.settings
    suggest = req.suggest and svc.llm.available       # suggestions need the AI judge

    key = svc.cache.make_key(
        file_sha256(path),
        svc.framework.version,
        s.prompt_version,
        svc.llm.cache_key(),
        req.coach,
        svc.roles.available,
        suggest,
    )

    cached = svc.cache.get(key)
    if cached:
        report = EvaluationReport(**cached)
        report.cached = True
    else:
        report = await run_in_threadpool(
            evaluate_file, path, file_type, svc,
            coach=req.coach, suggest=suggest, document_id=req.document_id,
        )
        svc.cache.set(key, report.model_dump())

    report.document_id = req.document_id
    svc.cache.save_report(req.document_id, report.model_dump())
    return report


@router.post("/compare", response_model=Comparison)
async def compare_evaluations(req: CompareRequest, svc=Depends(get_services)):
    """Diff two evaluated drafts (both reports must still be stored)."""
    before = svc.cache.load_report(req.before_id)
    after = svc.cache.load_report(req.after_id)
    if not before or not after:
        raise DocumentNotFoundError("One of the evaluations was not found (it may have expired).")
    return compare_reports(EvaluationReport(**before), EvaluationReport(**after))


@router.get("/{document_id}", response_model=EvaluationReport)
async def get_evaluation(document_id: str, svc=Depends(get_services)):
    data = svc.cache.load_report(document_id)
    if not data:
        raise DocumentNotFoundError("No evaluation found for this document (it may have expired).")
    return EvaluationReport(**data)


@router.post("/{document_id}/questions")
def ask_about_paper(document_id: str, question: PaperQuestion, svc=Depends(get_services)) -> dict[str, str]:
    data = svc.cache.load_report(document_id)
    if not data:
        raise DocumentNotFoundError("This evaluation was not found or has expired.")

    local = svc.llm.local
    if local is None or not local.available:
        raise HTTPException(status_code=503, detail="The local AI model is unavailable. Start it and try again.")

    report = EvaluationReport(**data)
    prompt = build_paper_prompt(report, question, svc.settings.local_llm_context_max_chars)
    try:
        answer = local.generate_text(PAPER_ASSISTANT_SYSTEM, prompt, max_output_tokens=550).text.strip()
    except RateLimitError as exc:
        raise HTTPException(status_code=429, detail="The local AI model is busy. Try again shortly.") from exc
    except LLMError as exc:
        raise HTTPException(status_code=502, detail="The local AI model could not answer. Try again.") from exc
    if not answer:
        raise HTTPException(status_code=502, detail="The local AI model returned an empty answer. Try again.")
    return {"answer": answer}
