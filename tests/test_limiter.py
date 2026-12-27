from server.limiter import Limiter


def test_blocks_a_visitor_after_the_limit_and_frees_them_later():
    now = [0.0]
    limiter = Limiter(limit=2, seconds=60, clock=lambda: now[0])

    assert [limiter.allow("a") for _ in range(3)] == [True, True, False]
    now[0] = 61
    assert limiter.allow("a")


def test_visitors_are_counted_separately():
    limiter = Limiter(limit=1, seconds=60, clock=lambda: 0.0)

    assert limiter.allow("a")
    assert limiter.allow("b")


def test_forgets_visitors_who_left():
    now = [0.0]
    limiter = Limiter(limit=1, seconds=60, clock=lambda: now[0])
    for number in range(50):
        limiter.allow(str(number))
    now[0] = 61
    limiter.allow("new")

    assert limiter.visitors() == 1
