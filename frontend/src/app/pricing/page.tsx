import Link from "next/link";
import { FREE_BETA, PLANS } from "@/lib/plans";
import { BGM_LEGAL } from "@/lib/bgm-legal";

export const metadata = {
  title: "💳 요금제 | K-AI MUSIC",
  description:
    "K-AI MUSIC 요금제 안내 — 무료 오픈 베타 진행 중(~2027-02-28). 베타 종료 후 적용될 개인 창작자 Free·Starter·Pro와 매장 BGM 요금제를 확인하세요.",
};

/** 무료 오픈 베타 종료일 (2027-02-28) — 베타 종료 후 아래 요금제가 적용될 예정 */
const BETA_END = "2027-02-28";

const won = (n: number) => `${n.toLocaleString("en-US")}원`;

interface PersonalPlan {
  id: "free" | "starter" | "pro";
  name: string;
  price: string;
  vat?: string;
  badge: string;
  summary: string;
  features: string[];
  cta: { href: string; label: string; primary?: boolean };
}

/**
 * 개인 창작자 3단 요금제 (베타 종료 후 적용 예정).
 * · Free: PLANS.free(믹싱 월 2곡) · api/lyrics free 월 5회 · score_plans free 월 5곡(1부·2부·4부)
 * · Starter·Pro: 베타 종료 후 오픈 예정 — 아직 서버에 결제·구독 기능이 없다(결제 버튼 대신 문의·무료 시작 링크).
 */
const PERSONAL_PLANS: PersonalPlan[] = [
  {
    id: "free",
    name: "Free",
    price: "0원",
    badge: "지금 무료",
    summary: "가볍게 시작하는 무료 이용권",
    features: ["믹싱·마스터링 월 2곡", "AI 작사 월 5회", "악보 생성 월 5곡 (1부·2부·4부)", "기본 차트 · 미리듣기"],
    cta: { href: "/studio", label: "베타 무료로 시작하기", primary: true },
  },
  {
    id: "starter",
    name: "Starter",
    price: "월 6,900원",
    vat: "부가세 포함",
    badge: "베타 종료 후 오픈 예정",
    summary: "꾸준히 곡을 내는 개인 창작자용",
    features: ["믹싱·마스터링 월 30곡", "AI 작사 · 악보 확대", "고화질 다운로드", "베타 종료 후 오픈 예정"],
    cta: { href: "/cs", label: "문의하기" },
  },
  {
    id: "pro",
    name: "Pro",
    price: "월 12,900원",
    vat: "부가세 포함",
    badge: "베타 종료 후 오픈 예정",
    summary: "심사·상업 이용까지 본격적으로",
    features: ["믹싱·마스터링 월 80곡", "전문가 우선 심사", "고화질 다운로드 · AI 작사·악보 확대", "베타 종료 후 오픈 예정"],
    cta: { href: "/cs", label: "문의하기" },
  },
];

/** 매장 BGM (B2B) — 기존 PLANS 의 매장 요금을 그대로 읽는다(단일 출처). */
const STORE_PLANS = [
  {
    id: "store_basic",
    name: PLANS.store_basic.label,
    price: `월 ${won(PLANS.store_basic.priceKrw)}`,
    summary: "단일 매장용",
    features: ["단일 매장 · 업종/시간대 플레이리스트", "상업 이용 확인서(법무 검토 후 확정)", "매장 BGM 수익 정산 안내"],
  },
  {
    id: "store_pro",
    name: PLANS.store_pro.label,
    price: `월 ${won(PLANS.store_pro.priceKrw)}`,
    summary: "대형 · 다지점용",
    features: ["다지점 · 지점별 채널", "이용 안내 일괄 제공(법무 검토 후 확정)", "업종/시간대 플레이리스트"],
  },
];

export default function PricingPage() {
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 py-2" data-pricing-page>
      {/* ============ 상단 배너 — 무료 오픈 베타 ============ */}
      <section className="hero" data-pricing-banner>
        <span className="hero-glow g1" aria-hidden="true" />
        <span className="hero-glow g2" aria-hidden="true" />
        <div className="relative z-10">
          <div className="flex flex-wrap gap-1.5">
            <span className="hero-chip gold" data-pricing-beta>
              🎁 무료 오픈 베타 진행 중 (~{BETA_END})
            </span>
            <span className="hero-chip">🎛️ 베타 기간 무료 회원 믹싱·마스터링 월 {FREE_BETA.monthlyUploads}곡</span>
            <span className="hero-chip">💳 베타 종료 후 요금제 적용 예정</span>
          </div>
          <h1 className="hero-title !text-[clamp(1.55rem,4.6vw,2.6rem)]">요금제</h1>
          <p className="hero-sub">
            베타 기간 동안 핵심 기능을 무료로 체험해 보세요. <b className="text-[#fde68a]">베타 종료 후 아래 요금제가 적용될 예정</b>입니다.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href="/studio" className="btn hero-cta" data-pricing-cta="beta">
              베타 무료로 시작하기
            </Link>
            <Link href="/cs" className="hero-ghost" data-pricing-cta="cs">
              문의하기
            </Link>
          </div>
          <p className="hero-note">실제 결제는 베타 종료 시점 별도 안내 후 적용됩니다.</p>
        </div>
      </section>

      {/* ============ 개인 창작자 3단 카드 ============ */}
      <section className="grid gap-2.5" aria-labelledby="pricing-personal-title" data-pricing-personal>
        <div className="svc-cats-head px-1">
          <div>
            <span className="svc-cats-badge">🎤 개인 창작자</span>
            <h2 id="pricing-personal-title">개인 창작자 요금제</h2>
            <p>Free는 지금도 0원 · Starter·Pro는 베타 종료 후 오픈 예정입니다. 지금은 어떤 요금도 청구되지 않습니다.</p>
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {PERSONAL_PLANS.map((p) => {
            const isFree = p.id === "free";
            return (
              <article
                key={p.id}
                className={`flex min-w-0 flex-col rounded-2xl border bg-surface p-4 shadow-[var(--shadow-sm)] ${isFree ? "border-primary" : "border-line"}`}
                data-plan={p.id}
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <h3 className="text-[1.08rem] font-black tracking-tight">{p.name}</h3>
                  <span
                    className="rounded-full px-2 py-0.5 text-[0.62rem] font-extrabold"
                    style={
                      isFree
                        ? { background: "var(--primary-soft)", color: "var(--primary)" }
                        : { background: "color-mix(in srgb, var(--gold) 14%, transparent)", color: "var(--gold)" }
                    }
                  >
                    {p.badge}
                  </span>
                </div>
                <p className="mt-0.5 text-[0.72rem] font-semibold text-muted">{p.summary}</p>
                <div className="mt-2.5 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                  <b className={`text-[1.5rem] font-black leading-tight tracking-tight ${isFree ? "text-primary" : "text-gold"}`}>{p.price}</b>
                  {p.vat ? <span className="text-[0.68rem] font-bold text-muted">{p.vat}</span> : null}
                </div>
                <ul className="mt-3 grid flex-1 content-start gap-1.5 text-[0.8rem] leading-snug">
                  {p.features.map((f) => (
                    <li key={f} className="flex items-start gap-1.5">
                      <span aria-hidden="true" className={isFree ? "text-primary" : "text-gold"}>
                        ✓
                      </span>
                      <span className="min-w-0 break-keep">{f}</span>
                    </li>
                  ))}
                </ul>
                <Link
                  href={p.cta.href}
                  className={`mt-4 w-full ${p.cta.primary ? "btn" : "btn-sub"}`}
                  data-plan-cta={p.id}
                >
                  {p.cta.label}
                </Link>
              </article>
            );
          })}
        </div>
      </section>

      {/* ============ 매장 BGM (B2B) ============ */}
      <section className="grid gap-2.5" aria-labelledby="pricing-store-title" data-pricing-store>
        <div className="svc-cats-head px-1">
          <div>
            <span className="svc-cats-badge">☕ 매장 BGM (B2B)</span>
            <h2 id="pricing-store-title">매장 BGM 예정 요금 · 오픈 소식 문의</h2>
            <p>매장 BGM은 현재 법무 검토 중입니다. {BGM_LEGAL.holdDetail} 지금은 신청·결제를 받지 않습니다. 오픈 소식은 문의로 남겨 주시면 알려 드립니다.</p>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {STORE_PLANS.map((s) => (
            <article key={s.id} className="flex min-w-0 flex-col rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-sm)]" data-plan={s.id}>
              <div className="flex flex-wrap items-center gap-1.5">
                <h3 className="text-[0.98rem] font-black tracking-tight">{s.name}</h3>
                <span
                  className="rounded-full px-2 py-0.5 text-[0.62rem] font-extrabold"
                  style={{ background: "color-mix(in srgb, var(--gold) 14%, transparent)", color: "var(--gold)" }}
                >
                  {s.summary}
                </span>
              </div>
              <b className="mt-2 text-[1.3rem] font-black leading-tight tracking-tight text-gold">{s.price}</b>
              <ul className="mt-3 grid flex-1 content-start gap-1.5 text-[0.8rem] leading-snug">
                {s.features.map((f) => (
                  <li key={f} className="flex items-start gap-1.5">
                    <span aria-hidden="true" className="text-gold">
                      ✓
                    </span>
                    <span className="min-w-0 break-keep">{f}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link href="/bgm" className="btn-sub flex-1" data-plan-cta={s.id}>
                  매장 BGM 보기
                </Link>
                <Link href="/cs" className="btn-sub flex-1" data-plan-cta={`${s.id}-cs`}>
                  문의하기
                </Link>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* ============ 결제 전 안내 ============ */}
      <p
        className="rounded-xl border border-line bg-surface px-3 py-2.5 text-[0.74rem] leading-relaxed text-muted"
        data-pricing-payment-note
      >
        실제 결제는 베타 종료 시점 별도 안내 후 적용됩니다. 현재는 유료 결제·구독 기능이 아직 없어 청구되는 요금이 없으며, 베타
        기간(~{BETA_END})에는 핵심 기능을 무료로 이용할 수 있습니다.
      </p>
    </div>
  );
}
