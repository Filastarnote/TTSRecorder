from __future__ import annotations

from pydantic import BaseModel, Field


class ShortSummary(BaseModel):
    summary: str = Field(description="Краткое содержание, не более 120 слов")
    key_entities: list[dict] = Field(default_factory=list)


class SummarySection(BaseModel):
    title: str
    summary: str
    segment_ids: list[int] = Field(default_factory=list)


class DetailedSummary(BaseModel):
    overall: str
    sections: list[SummarySection] = Field(default_factory=list)


class Topic(BaseModel):
    title: str
    description: str
    share_pct: float | None = None
    segment_ids: list[int] = Field(default_factory=list)


class Topics(BaseModel):
    topics: list[Topic] = Field(default_factory=list)


class KeyPoint(BaseModel):
    text: str
    importance: int | None = Field(default=None, ge=1, le=5)
    segment_ids: list[int] = Field(default_factory=list)


class KeyPoints(BaseModel):
    points: list[KeyPoint] = Field(default_factory=list)


class Decision(BaseModel):
    text: str
    rationale: str | None = None
    owner: str | None = None
    segment_ids: list[int] = Field(default_factory=list)


class Decisions(BaseModel):
    decisions: list[Decision] = Field(default_factory=list)


class ActionItem(BaseModel):
    task: str
    assignee: str | None = None
    due_date: str | None = None
    priority: str | None = None
    status: str = "proposed"
    segment_ids: list[int] = Field(default_factory=list)


class ActionItems(BaseModel):
    items: list[ActionItem] = Field(default_factory=list)


class Question(BaseModel):
    text: str
    asked_by: str | None = None
    answered: bool = False
    answer: str | None = None
    segment_ids: list[int] = Field(default_factory=list)


class Questions(BaseModel):
    questions: list[Question] = Field(default_factory=list)


class Participant(BaseModel):
    name: str | None = None
    speaker_label: str | None = None
    role: str | None = None
    talk_time_sec: float | None = None


class MeetingReview(BaseModel):
    summary: str
    participants: list[Participant] = Field(default_factory=list)
    agenda: list[str] = Field(default_factory=list)
    outcomes: list[str] = Field(default_factory=list)
    risks: list[str] = Field(default_factory=list)
    open_issues: list[str] = Field(default_factory=list)
    next_steps: list[str] = Field(default_factory=list)
    sentiment: str | None = None
    quality_notes: list[str] = Field(default_factory=list)


class StructureSection(BaseModel):
    title: str
    summary: str
    start_sec: float | None = None
    end_sec: float | None = None
    segment_ids: list[int] = Field(default_factory=list)


class Structure(BaseModel):
    sections: list[StructureSection] = Field(default_factory=list)


KIND_MODELS: dict[str, type[BaseModel]] = {
    "short_summary": ShortSummary,
    "detailed_summary": DetailedSummary,
    "topics": Topics,
    "key_points": KeyPoints,
    "decisions": Decisions,
    "action_items": ActionItems,
    "questions": Questions,
    "meeting_review": MeetingReview,
    "structure": Structure,
}
