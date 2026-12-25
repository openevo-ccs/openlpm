"""Tests for the plan dates the import works out. Run: python scripts/test_import_curriculum_repository.py"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import import_curriculum_repository as imp  # noqa: E402

EVENT = "policy-timeline-event"


def chain(*contents):
    """Builds a chain of editions, oldest first, and returns their (from, until) dates after the import rule ran."""
    records, edges = [], []
    for i, content in enumerate(contents):
        event_date, start, end = imp.compute_standalone_dates(EVENT, content)
        records.append({"source_record_id": f"e{i}", "content": content, "event_date": event_date, "effective_from": start, "effective_until": end})
        if i:
            edges.append(("x", f"e{i}", f"e{i - 1}"))
    for order in (edges, edges[::-1]):  # the order of the links must not matter
        resolved, unresolved = imp.resolve_supersession_chains({"x": records}, order)
        assert resolved == len(edges) and not unresolved
    assert all(r["event_date"] is None for r in records)
    return [(r["effective_from"], r["effective_until"]) for r in records]


def test_without_an_end_date_the_next_start_ends_the_edition():
    assert chain({"dateStart": "1999-08-01"}, {"dateStart": "2024-11-13"}) == [("1999-08-01", "2024-11-13"), ("2024-11-13", None)]


def test_an_edition_keeps_its_own_end_date():
    got = chain({"dateStart": "1999-08-01"}, {"dateStart": "2024-11-13", "dateEnd": "2029-07-31"}, {"dateStart": "2026-08-01"})
    assert got == [("1999-08-01", "2024-11-13"), ("2024-11-13", "2029-07-31"), ("2026-08-01", None)]


if __name__ == "__main__":
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)
