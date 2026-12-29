import pytest

from server.limiter import Limiter, SharedLimiter, visitor_key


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


def test_remembers_no_more_visitors_than_the_cap():
    limiter = Limiter(limit=5, seconds=60, clock=lambda: 0.0, max_visitors=3)

    for number in range(100):
        assert limiter.allow(str(number))

    assert limiter.visitors() == 3


def test_a_full_limiter_forgets_the_visitor_seen_longest_ago():
    limiter = Limiter(limit=1, seconds=60, clock=lambda: 0.0, max_visitors=2)
    limiter.allow("busy")
    limiter.allow("quiet")
    assert not limiter.allow("busy")  # refused, but seen again

    limiter.allow("new")

    assert not limiter.allow("busy")
    assert limiter.allow("quiet")


def test_a_shared_limiter_counts_everyone_together():
    now = [0.0]
    limiter = SharedLimiter(limit=2, seconds=60, clock=lambda: now[0])

    assert [limiter.allow(visitor) for visitor in ("a", "b", "c")] == [True, True, False]
    assert limiter.visitors() == 1
    now[0] = 61
    assert limiter.allow("c")


def test_each_ip_address_has_its_own_short_key():
    keys = [visitor_key(host) for host in ("203.0.113.7", "203.0.113.8", "2001:db8::1")]

    assert len(set(keys)) == 3
    assert all(len(key) <= 32 for key in keys)
    assert visitor_key("2001:0db8:0000:0000:0000:0000:0000:0001") == visitor_key("2001:db8::1")


@pytest.mark.parametrize("host", [None, "", "not-an-address", "203.0.113.7, 10.0.0.1", "9" * 10_000])
def test_anything_that_is_not_an_ip_address_shares_one_key(host):
    assert visitor_key(host) == "unknown"


def test_a_long_zone_name_does_not_make_a_long_key():
    assert visitor_key("fe80::1%" + "x" * 10_000) == visitor_key("fe80::1")
