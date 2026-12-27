from datetime import datetime, timedelta

import pytest

from server.budget import IST, Budget, BudgetSpent


class Clock:
    def __init__(self):
        self.now = datetime(2026, 12, 28, 10, 0, tzinfo=IST)

    def __call__(self):
        return self.now


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def budget(tmp_path, clock):
    return Budget(tmp_path / "data" / "spend.json", total=10, daily=4, clock=clock)


def test_refuses_a_call_that_would_pass_the_daily_limit(budget):
    budget.charge(3.5)

    with pytest.raises(BudgetSpent):
        budget.charge(0.6)


def test_a_refused_call_is_not_counted(budget):
    budget.charge(3.5)
    with pytest.raises(BudgetSpent):
        budget.charge(0.6)

    budget.charge(0.5)


def test_the_daily_limit_starts_again_at_midnight_in_india(budget, clock):
    budget.charge(4)
    clock.now = datetime(2026, 12, 29, 0, 0, 1, tzinfo=IST)

    budget.charge(4)


def test_the_total_limit_never_starts_again(budget, clock):
    for _ in range(2):
        budget.charge(4)
        clock.now += timedelta(days=1)

    with pytest.raises(BudgetSpent):
        budget.charge(2.5)


def test_spending_survives_a_restart(tmp_path, clock):
    path = tmp_path / "spend.json"
    Budget(path, total=10, daily=4, clock=clock).charge(4)

    with pytest.raises(BudgetSpent):
        Budget(path, total=10, daily=4, clock=clock).charge(0.1)


def test_a_damaged_file_stops_the_server_instead_of_starting_from_zero(tmp_path, clock):
    path = tmp_path / "spend.json"
    path.write_text("not json")

    with pytest.raises(ValueError):
        Budget(path, total=10, daily=4, clock=clock)
