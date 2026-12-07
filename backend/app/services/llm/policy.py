"""backend/app/services/llm/policy.py"""
"""Reserve Gemini for a single batch of essential judgments per evaluation."""
import logging
from dataclasses import dataclass

from app.core.config import Settings
from app.core.errors import LLMError, RateLimitError
from app.schemas.report import Usage
from app.schemas.verdict import Verdict
from app.services.framework.compiler import compile_component
from app.services.llm.token_budget import estimate_tokens

from .base import LLMClient
from .coach import write_feedback
from .judge import GroupInput, build_prompt, judge_group
from .rate_limit import GeminiQuota
from .suggest import suggest_fixes

log = logging.getLogger(__name__)

# Title specificity, abstract novelty, and the introduction's motivation.
GEMINI_CRITERIA = frozenset({"SP1", "T4", "W1"})


@dataclass
class RoutingDecision:
    gemini: list[GroupInput]
    local: list[GroupInput]


def _block_tokens(item: GroupInput) -> int:
    only = {p.criterion.id for p in item.pendings}
    return estimate_tokens(compile_component(item.component, only) + "\nTEXT:\n" + item.text)


class LLMPolicy:
    """Routes judge, suggestion and coach work across Gemini and a local model."""

    name = "policy"

    def __init__(
        self,
        gemini: LLMClient | None,
        local: LLMClient | None,
        quota: GeminiQuota,
        settings: Settings,
    ):
        self.gemini = gemini
        self.local = local
        self.quota = quota
        self.settings = settings

    # ---- state -------------------------------------------------------

    @property
    def gemini_available(self) -> bool:
        return bool(self.gemini and self.gemini.available and not self.quota.cooling_down())

    @property
    def local_available(self) -> bool:
        return bool(self.local and self.local.available)

    @property
    def available(self) -> bool:
        return self.gemini_available or self.local_available

    @property
    def model(self) -> str:
        names = []
        if self.gemini_available:
            names.append(self.gemini.model)
        if self.local_available:
            names.append(self.local.model)
        return " + ".join(names)

    def cache_key(self) -> str:
        """Everything that changes the verdicts, for the result cache."""
        return "|".join(
            [
                self.gemini.model if self.gemini_available else "no-gemini",
                self.local.model if self.local_available else "no-local",
                f"r{self.settings.routing_version}",
                f"essential-v1:{self.settings.gemini_max_calls_per_eval > 0}:{self.settings.gemini_max_input_tokens}",
            ]
        )

    # ---- quota accounting -------------------------------------------

    @staticmethod
    def _gemini_used(usage: Usage) -> tuple[int, int]:
        slot = usage.by_provider.get("gemini")
        return (slot.input_tokens, slot.output_tokens) if slot else (0, 0)

    def _tracked_gemini(self, usage: Usage, fn):
        """Run a Gemini call and record its tokens against the local quota guard."""
        before_in, before_out = self._gemini_used(usage)
        try:
            return fn()
        except RateLimitError:
            self.quota.trip(self.settings.gemini_circuit_breaker_s)
            raise
        finally:
            after_in, after_out = self._gemini_used(usage)
            self.quota.record(after_in - before_in, after_out - before_out)

    # ---- judge -------------------------------------------------------

    def _split(
        self, items: list[GroupInput], system: str, template: str, settings: Settings
    ) -> RoutingDecision:
        if settings.gemini_max_calls_per_eval <= 0 or not self.gemini_available or not self.quota.can_call():
            return RoutingDecision([], list(items))

        gemini: list[GroupInput] = []
        local: list[GroupInput] = []
        system_tokens = estimate_tokens(system)
        for item in items:
            essential = [p for p in item.pendings if p.criterion.id in GEMINI_CRITERIA]
            if not essential:
                local.append(item)
                continue

            candidate = GroupInput(item.component, essential, item.text)
            prompt, _ = build_prompt(template, [*gemini, candidate])
            input_tokens = system_tokens + estimate_tokens(prompt)
            if input_tokens > settings.gemini_max_input_tokens or not self.quota.can_call(input_tokens):
                local.append(item)
                continue

            gemini.append(candidate)
            remaining = [p for p in item.pendings if p.criterion.id not in GEMINI_CRITERIA]
            if remaining:
                local.append(GroupInput(item.component, remaining, item.text))
        return RoutingDecision(gemini, local)

    def _chunks(
        self, items: list[GroupInput], settings: Settings
    ) -> list[list[GroupInput]]:
        chunks: list[list[GroupInput]] = []
        current: list[GroupInput] = []
        tokens = 0
        for it in items:
            cost = _block_tokens(it)
            full = (
                len(current) >= settings.local_max_groups_per_call
                or tokens + cost > settings.local_max_tokens_per_call
            )
            if current and full:
                chunks.append(current)
                current, tokens = [], 0
            current.append(it)
            tokens += cost
        if current:
            chunks.append(current)
        return chunks

    @staticmethod
    def _missing_subset(
        items: list[GroupInput], out: dict[str, Verdict]
    ) -> list[GroupInput]:
        """Groups whose criteria the provider did not answer (bad JSON, empty reply)."""
        result: list[GroupInput] = []
        for it in items:
            picked = [p for p in it.pendings if p.criterion.id not in out]
            if picked:
                result.append(GroupInput(it.component, picked, it.text))
        return result

    def judge(
        self,
        items: list[GroupInput],
        system: str,
        local_system: str,
        template: str,
        usage: Usage,
        settings: Settings,
    ) -> dict[str, Verdict]:
        if not items:
            return {}

        decision = self._split(items, system, template, settings)
        out: dict[str, Verdict] = {}

        if decision.gemini:
            try:
                out.update(
                    self._tracked_gemini(
                        usage,
                        lambda: judge_group(
                            self.gemini, system, template, decision.gemini, usage, settings, repair=False
                        ),
                    )
                )
            except (RateLimitError, LLMError) as exc:
                log.warning("Gemini judge unavailable, falling back to local: %s", exc)
                decision.local = decision.gemini + decision.local
            else:
                # A call can "succeed" and still answer only some criteria.
                missing = self._missing_subset(decision.gemini, out)
                if missing:
                    log.warning(
                        "Gemini answered %d of %d groups; rerouting the rest locally.",
                        len(decision.gemini) - len(missing), len(decision.gemini),
                    )
                    decision.local = missing + decision.local

        if decision.local:
            if not self.local_available:
                log.warning("Local LLM unavailable; %d groups left for the fallback", len(decision.local))
            else:
                for chunk in self._chunks(decision.local, settings):
                    try:
                        out.update(
                            judge_group(self.local, local_system, template, chunk, usage, settings)
                        )
                    except RateLimitError:
                        log.warning("Local LLM refused a call; stopping local judging.")
                        break

        return out

    # ---- suggestions and coach ---------------------------------------

    def suggest(self, template: str, items, usage: Usage):
        if not self.local_available:
            return {}
        try:
            return suggest_fixes(self.local, template, items, usage)
        except (RateLimitError, LLMError):
            return {}

    def coach(self, template: str, verdicts: list[Verdict], usage: Usage) -> str | None:
        if not self.local_available:
            return None
        try:
            return write_feedback(self.local, template, verdicts, usage)
        except (RateLimitError, LLMError):
            return None
