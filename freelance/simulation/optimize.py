"""어디에 힘을 써야 하는지 정하는 비교 (revenue_sim.py 모델 위에서 계산).

1) 수단별 효과: 기본 시나리오에서 수단을 하나씩만 바꿨을 때 26주 실수령이 얼마나 달라지는가
2) 목표 문의 수: 26주 내 실수령 100만원 달성 확률이 50% / 80%가 되려면 주당 문의가 몇 건 필요한가

수수료는 크몽 공식 정책, 그 밖의 입력값은 모두 가정임 (RESULTS.md 참고). 실행: python optimize.py
"""
import argparse
from dataclasses import replace

from revenue_sim import BASE, SCENARIOS, TAX, run, with_trial

B, P0, PMAX, REJ = SCENARIOS["기본"]
CAP = 6


def net_no_fee(price: float) -> float:
    """플랫폼 수수료가 없는 채널(예: 숨고)의 건당 실수령. 견적 비용은 포함하지 않음."""
    return price * (1 - TAX)


def priced(mult: float):
    return replace(BASE, prices=tuple(p * mult for p in BASE.prices))


# (표시 이름, run()에 넘길 인자)
LEVERS = [
    ("현행 (기본 시나리오)", {}),
    ("문의 2배 (주 1.4건)", {"scen": (B * 2, P0, PMAX, REJ)}),
    ("문의 4배 (주 2.8건)", {"scen": (B * 4, P0, PMAX, REJ)}),
    ("전환율 +5%p (15% -> 20%)", {"scen": (B, P0 + 0.05, PMAX + 0.05, REJ)}),
    ("가격 x1.5", {"packages": priced(1.5)}),
    ("수수료 없는 채널로 수주", {"net_fn": net_no_fee}),
    ("체험 패키지 (수주 +30% 가정)", {"packages": with_trial(0.3), "conv_lift": 0.3}),
    ("가용 작업일 6 -> 3일", {"cap": 3}),
    ("문의 4배 + 가격 x1.5", {"scen": (B * 4, P0, PMAX, REJ), "packages": priced(1.5)}),
]


def evaluate(runs, seed, scen=None, cap=CAP, **kw):
    return run(runs, seed, cap, scenarios={"x": scen or (B, P0, PMAX, REJ)}, **kw)["x"]


def lever_table(runs, seed):
    rows = [(label, evaluate(runs, seed, **kw)) for label, kw in LEVERS]
    return rows


def required_inquiries(runs, seed, target_p, grid=None, **kw):
    """26주 내 달성 확률이 target_p 이상이 되는 가장 작은 주당 기본 문의 수 (격자 탐색). 없으면 None."""
    for b in grid or [x / 4 for x in range(2, 41)]:  # 0.5 ~ 10.0, 0.25 간격
        if evaluate(runs, seed, scen=(b, P0, PMAX, REJ), **kw)["P(<=26주)"] >= target_p:
            return b
    return None


REQUIRED_CASES = [
    ("크몽, 현재 가격", {}),
    ("크몽, 가격 x1.5", {"packages": priced(1.5)}),
    ("수수료 없는 채널, 현재 가격", {"net_fn": net_no_fee}),
    ("수수료 없는 채널, 가격 x1.5", {"net_fn": net_no_fee, "packages": priced(1.5)}),
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--runs", type=int, default=5000)
    ap.add_argument("--seed", type=int, default=42)
    a = ap.parse_args()
    rows = lever_table(a.runs, a.seed)
    base_mean = rows[0][1]["26주 실수령 평균"]
    print(f"## 수단별 효과 (기본 시나리오에서 하나씩 변경, 가용 {CAP}일/주, 26주, {a.runs}회)")
    print("| 수단 | 26주 내 100만 | 26주 실수령 평균(만원) | 현행 대비 |")
    print("|---|---|---|---|")
    for label, r in rows:
        m = r["26주 실수령 평균"]
        print(f"| {label} | {r['P(<=26주)']:.0%} | {m:.0f} | x{m / base_mean:.2f} |")
    print("\n## 26주 내 100만원에 필요한 주당 기본 문의 수 (전환 15%, 거절 20%)")
    print("| 조건 | 달성 확률 50% | 달성 확률 80% |")
    print("|---|---|---|")
    for label, kw in REQUIRED_CASES:
        need = [required_inquiries(a.runs, a.seed, p, **kw) for p in (0.5, 0.8)]
        print(f"| {label} | " + " | ".join("10건 초과" if n is None else f"{n:g}건" for n in need) + " |")


if __name__ == "__main__":
    main()
