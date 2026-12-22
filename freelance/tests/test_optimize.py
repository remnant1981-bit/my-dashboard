"""simulation/optimize.py: 수단별 효과 비교와 목표 문의 수 탐색."""
import importlib.util
import sys
from pathlib import Path

import pytest

SIM_DIR = Path(__file__).resolve().parent.parent / "simulation"


@pytest.fixture(scope="module")
def opt():
    sys.path.insert(0, str(SIM_DIR))
    try:
        spec = importlib.util.spec_from_file_location("optimize", SIM_DIR / "optimize.py")
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
    finally:
        sys.path.remove(str(SIM_DIR))
    return mod


def test_no_fee_channel_keeps_more_per_order(opt):
    from_kmong = sys.modules["revenue_sim"].net_of
    for price in (4.0, 8.0, 15.0, 30.0):
        assert opt.net_no_fee(price) > from_kmong(price)
        assert opt.net_no_fee(price) == pytest.approx(price * 0.967)


def test_lever_table_starts_with_baseline_and_ranks_inquiries_first(opt):
    rows = dict(opt.lever_table(800, 7))
    mean = lambda k: rows[k]["26주 실수령 평균"]
    assert list(rows)[0] == "현행 (기본 시나리오)"
    base = mean("현행 (기본 시나리오)")
    assert mean("문의 4배 (주 2.8건)") > mean("문의 2배 (주 1.4건)") > base
    # 단일 수단 가운데 문의 2배가 가격·전환·채널·체험보다 효과가 큼
    for other in ("전환율 +5%p (15% -> 20%)", "가격 x1.5", "수수료 없는 채널로 수주", "체험 패키지 (수주 +30% 가정)"):
        assert mean("문의 2배 (주 1.4건)") > mean(other) > base * 0.95
    # 가용 작업일을 절반으로 줄여도 결과는 크게 변하지 않음 (병목이 아님)
    assert mean("가용 작업일 6 -> 3일") > base * 0.8


def test_required_inquiries_is_ordered(opt):
    grid = [1.0, 1.5, 2.0, 2.5, 3.0, 4.0]
    p50 = opt.required_inquiries(600, 3, 0.5, grid=grid)
    p80 = opt.required_inquiries(600, 3, 0.8, grid=grid)
    assert p50 is not None and p80 is not None and p50 <= p80
    cheaper = opt.required_inquiries(600, 3, 0.5, grid=grid, net_fn=opt.net_no_fee, packages=opt.priced(1.5))
    assert cheaper <= p50


def test_required_inquiries_returns_none_when_unreachable(opt):
    assert opt.required_inquiries(200, 3, 0.99, grid=[0.5]) is None
