from server.awake import keep_awake


class Rounds:
    """Lets the loop run a set number of times without waiting."""

    def __init__(self, count):
        self.left = count
        self.waits = []

    def wait(self, seconds):
        self.waits.append(seconds)
        self.left -= 1
        return self.left < 0


def test_visits_our_own_address_before_the_host_goes_to_sleep():
    visited, rounds = [], Rounds(3)

    keep_awake("https://coach.example/", rounds, visited.append)

    assert visited == ["https://coach.example/api/health"] * 3
    assert max(rounds.waits) < 15 * 60


def test_a_failed_visit_does_not_end_it():
    visited = []

    def visit(url):
        visited.append(url)
        raise OSError("no network")

    keep_awake("https://coach.example", Rounds(2), visit)

    assert len(visited) == 2
