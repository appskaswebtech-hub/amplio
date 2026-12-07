import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";

/** Plan tiers by orders per month. Shown only: billing isn't connected yet. */
const TIERS = [
  { max: 1000, label: "Up to 1,000 orders", price: "$59/mo" },
  { max: 2500, label: "1,000–2,500 orders", price: "$89/mo" },
  { max: 5000, label: "2,500–5,000 orders", price: "$169/mo" },
  { max: 10000, label: "5,000–10,000 orders", price: "$329/mo" },
  { max: 20000, label: "10,000–20,000 orders", price: "$499/mo" },
  { max: Infinity, label: "Over 20,000 orders", price: "contact sales" },
] as const;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  let orders: number | null = null;
  try {
    const res = await admin.graphql(
      `#graphql
      query PlanVolume($query: String) { ordersCount(query: $query, limit: null) { count } }`,
      { variables: { query: `created_at:>=${since}` } },
    );
    orders = (await res.json()).data?.ordersCount?.count ?? null;
  } catch (e) {
    console.error("plan volume query failed", e);
  }
  return { orders };
};

function PlanIcon({
  name,
}: {
  name: "crown" | "layers" | "tag" | "box" | "support" | "star" | "info";
}) {
  const paths: Record<string, React.ReactNode> = {
    crown: (
      <>
        <path
          d="m4 12 8 8 7-15 7 15 8-8-5 22H9Z"
          fill="url(#plan-gold)"
          stroke="#ffc52a"
          strokeWidth="1.5"
        />
        <circle cx="4" cy="11" r="2.5" fill="#ffe98b" />
        <circle cx="19" cy="4" r="2.5" fill="#fff4a0" />
        <circle cx="34" cy="11" r="2.5" fill="#ffe98b" />
        <path d="M10 29h18" stroke="#ffed84" strokeWidth="2" />
        <defs>
          <linearGradient
            id="plan-gold"
            x1="19"
            y1="4"
            x2="19"
            y2="35"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="#fff29d" />
            <stop offset=".5" stopColor="#ffd446" />
            <stop offset="1" stopColor="#ffaf04" />
          </linearGradient>
        </defs>
      </>
    ),
    layers: <path d="m19 3 16 8-16 8-16-8ZM3 19l16 8 16-8M3 27l16 8 16-8" />,
    tag: (
      <>
        <path d="M20 3h14v14L16 35 2 21Z" />
        <circle cx="28" cy="9" r="2" />
      </>
    ),
    box: (
      <>
        <path d="m19 3 15 7v19l-15 7-15-7V10ZM4 10l15 7 15-7M19 17v19M11 7l15 7v7" />
      </>
    ),
    support: (
      <>
        <path d="M4 25V16a15 15 0 0 1 30 0v9M6 18H3v13h7V18ZM32 18h3v13h-7V18ZM30 31c0 6-5 6-10 6" />
      </>
    ),
    star: (
      <path
        d="m19 2 5.1 10.4 11.5 1.7-8.3 8 2 11.4L19 28.1 8.7 33.5l2-11.4-8.3-8 11.5-1.7Z"
        fill="#ffe777"
        stroke="#ffc546"
      />
    ),
    info: (
      <>
        <circle cx="19" cy="19" r="16" />
        <path d="M19 16v12M19 10h.01" />
      </>
    ),
  };
  return (
    <svg
      className="pl-icon"
      viewBox="0 0 38 40"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

const STYLE = `
body:has(.pp-plan) { margin:0; min-height:100vh; background:radial-gradient(ellipse at 50% 20%,#f2f3ff,transparent 60%),linear-gradient(120deg,#e5eaff,#f6f7ff 55%,#e8eaff); }
.pp-plan { box-sizing:border-box; position:relative; isolation:isolate; width:100%; max-width:1200px; margin:0 auto; padding:38px 24px 42px; color:#080b35; font:16px/1.4 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
.pp-plan *,.pp-plan *::before,.pp-plan *::after { box-sizing:border-box; }
.pl-page-wave { position:absolute; z-index:-1; pointer-events:none; width:56%; height:150px; top:0; right:0; opacity:.65; mask-image:linear-gradient(to right,transparent,#000 40%); -webkit-mask-image:linear-gradient(to right,transparent,#000 40%); }.pl-page-wave-bottom { top:auto; right:auto; left:0; bottom:0; transform:rotate(180deg); width:70%; height:145px; opacity:.45; }
.pl-settings-link { position:absolute; right:26px; top:8px; color:#405c9a; font-size:12px; text-decoration:none; }.pl-settings-link:hover { text-decoration:underline; }
.pl-top { display:grid; grid-template-columns:minmax(0,.9fr) minmax(0,1.5fr); gap:22px; align-items:stretch; }
.pl-surface { position:relative; isolation:isolate; min-width:0; overflow:hidden; border:1px solid #fdfdff; border-top:2px solid white; border-radius:28px; background:linear-gradient(130deg,#ffffffa8,#f7f9ff8c); box-shadow:0 12px 20px #536bdf20,inset 0 0 0 1px #ffffffad; }
.pl-current { min-height:155px; padding:27px 23px; }.pl-current-heading { display:flex; align-items:center; gap:18px; position:relative; z-index:1; }.pl-tile { display:grid; place-items:center; flex:none; width:65px; height:64px; border-radius:20px; color:#0751ff; background:linear-gradient(140deg,#f4f8ff,#cadbff); box-shadow:0 7px 9px #466cdb22,inset 0 1px 1px #fff; }.pl-crown-tile { border:1px solid #527eff; color:#ffe151; background:linear-gradient(145deg,#6c88ff,#073bff 66%,#0035c7); box-shadow:0 8px 12px #496adb38,inset 0 1px 1px #97b1ff; }.pl-icon { display:block; width:32px; height:34px; flex:none; color:inherit; }.pl-tile .pl-icon { width:43px; height:45px; }
.pl-current h1,.pl-volume h2 { margin:0; font-size:24px; font-weight:800; line-height:1.15; letter-spacing:-.8px; }.pl-current p { margin:5px 0 0; color:#3c4776; font-size:15px; letter-spacing:-.5px; }.pl-card-wave { position:absolute; inset:auto 0 0; z-index:-1; width:100%; height:83px; pointer-events:none; }
.pl-volume { display:flex; flex-direction:column; justify-content:space-between; min-height:155px; padding:20px 18px 14px; }.pl-volume-header { display:flex; align-items:center; gap:18px; padding-right:155px; min-height:70px; }.pl-volume-header p { margin:4px 0 0; font-size:17px; color:#3c4776; letter-spacing:-.5px; }.pl-volume-art { position:absolute; right:13px; top:3px; width:170px; height:112px; object-fit:contain; pointer-events:none; filter:drop-shadow(0 5px 4px #496adb15); }
.pl-volume-note { position:relative; z-index:1; display:flex; align-items:center; gap:11px; padding:9px 12px; margin:14px 0 0; color:#101944; background:linear-gradient(110deg,#dce5ff,#d7e2ff); border-radius:17px; font-size:13px; line-height:1.4; letter-spacing:-.2px; }.pl-volume-note>.pl-icon { width:24px; height:24px; color:#0751ff; }.pl-volume-note strong { color:#073aff; font-weight:800; }
.pl-pricing { display:grid; grid-template-columns:280px minmax(0,1fr); gap:0; margin-top:29px; align-items:stretch; }
.pl-pricing-banner { position:relative; isolation:isolate; display:flex; flex-direction:column; align-items:center; text-align:center; overflow:hidden; min-height:385px; padding:25px 22px 0; border:1px solid #729fff; border-top:2px solid #7ca5ff; border-radius:29px; color:#fff; background:radial-gradient(ellipse at 0 100%,#b8aaff,transparent 55%),linear-gradient(125deg,#3d8eff,#143dca 52%,#0730b6); box-shadow:0 9px 15px #536bdf24,inset 0 0 0 1px #ffffff55; }
.pl-pricing-banner::before { content:""; position:absolute; z-index:-1; top:-90px; left:-200px; width:430px; height:430px; border-radius:45%; background:linear-gradient(140deg,#ffffff10,#ffffff00); transform:rotate(35deg); }.pl-pricing-banner>.pl-icon { width:58px; height:61px; color:white; margin-bottom:6px; }.pl-pricing-banner h2 { margin:0; font-size:36px; font-weight:800; line-height:1.15; letter-spacing:-1px; }.pl-pricing-banner p { max-width:220px; margin:12px 0 0; font-size:18px; line-height:1.25; font-weight:600; letter-spacing:-.7px; }.pl-pricing-art { display:block; width:calc(100% + 34px); max-width:310px; height:200px; object-fit:contain; margin:18px -17px 0; margin-top:auto; pointer-events:none; }
.pl-pricing-shell { padding:19px 18px 20px 22px; border:2px solid #fff; border-radius:40px; background:linear-gradient(130deg,#ffffff9c,#fafbffd9); box-shadow:0 13px 22px #536bdf24,inset 0 0 0 1px #ffffffa8; }
.pp-tiers { list-style:none; margin:0; padding:9px; border:1px solid white; border-radius:27px; background:linear-gradient(120deg,#fff,#f7f9ff); box-shadow:0 7px 15px #496adb1d,inset 0 1px 1px #fff; }
.pl-tier { display:grid; grid-template-columns:51px minmax(0,1fr) 155px; align-items:center; gap:17px; min-height:51px; padding:5px 13px; border-bottom:1px solid #e0e4f7; }.pl-tier:last-child { border-bottom:0; }.pl-tier-icon { display:grid; place-items:center; width:46px; height:39px; flex:none; color:#063cdb; border-radius:13px; background:linear-gradient(130deg,#f1f5ff,#e1e9ff); }.pl-tier-icon .pl-icon { width:27px; height:29px; }.pl-tier-label { font-size:18px; font-weight:650; letter-spacing:-.6px; line-height:1.25; }.pl-tier-price { display:inline-flex; align-items:center; justify-content:center; justify-self:end; min-width:146px; min-height:37px; padding:5px 13px; border-radius:24px; background:linear-gradient(120deg,#eceeff,#e3e7fc); color:#050a3e; font-size:20px; font-weight:800; letter-spacing:-.6px; white-space:nowrap; }
.pl-tier[aria-current="true"] { position:relative; isolation:isolate; overflow:hidden; margin:-1px -1px 3px; padding:10px 14px; min-height:60px; border:1px solid #5793ff; border-radius:17px; color:white; background:linear-gradient(115deg,#3b7aff,#0647f0 55%,#0726d5); box-shadow:0 5px 8px #496adb24,inset 0 1px 1px #86afff; }.pl-tier[aria-current="true"]::before { content:""; position:absolute; z-index:-1; right:0; top:0; width:45%; height:100%; background:linear-gradient(150deg,#ffffff1c,#ffffff00); clip-path:polygon(40% 0,100% 0,100% 100%,0 100%); }.pl-tier[aria-current="true"] .pl-tier-icon { background:transparent; color:#ffe05b; }.pl-tier[aria-current="true"] .pl-tier-label { font-weight:750; }.pl-tier[aria-current="true"] .pl-tier-price { color:#073aff; background:linear-gradient(#fff,#f4f7ff); }
.pl-tier-price-contact { color:#0637dc; background:white; border:2px solid #1647ff; border-radius:25px; padding:5px 16px; font-size:18px; text-transform:capitalize; box-shadow:0 4px 6px #496adb1c; }
.pp-plan a:focus-visible { outline:3px solid #0751ff; outline-offset:3px; }
@media(max-width:1100px) { .pl-top { grid-template-columns:minmax(0,1fr) minmax(0,1.55fr); gap:18px; }.pl-current { padding:24px 18px; }.pl-current-heading { gap:14px; }.pl-current h1,.pl-volume h2 { font-size:22px; }.pl-tile { width:57px; height:57px; border-radius:17px; }.pl-tile .pl-icon { width:37px; height:39px; }.pl-current p { font-size:14px; }.pl-volume-header { padding-right:125px; gap:13px; }.pl-volume-header p { font-size:15px; }.pl-volume-art { width:135px; height:102px; top:6px; }.pl-pricing { grid-template-columns:245px minmax(0,1fr); }.pl-tier { grid-template-columns:41px minmax(0,1fr) 132px; gap:12px; padding-left:9px; padding-right:9px; }.pl-tier-icon { width:39px; }.pl-tier-label { font-size:16px; }.pl-tier-price { min-width:126px; font-size:18px; }.pl-tier-price-contact { font-size:15px; }.pl-pricing-banner h2 { font-size:32px; }.pl-pricing-banner p { font-size:17px; }.pl-pricing-banner { padding:23px 17px 0; } }
@media(max-width:850px) { .pp-plan { padding:28px 17px 30px; }.pl-top { grid-template-columns:minmax(0,1fr); gap:15px; }.pl-current { min-height:140px; padding:25px; }.pl-volume { min-height:155px; }.pl-current h1,.pl-volume h2 { font-size:24px; }.pl-volume-header { padding-right:155px; }.pl-volume-art { width:170px; height:112px; }.pl-volume-header p { font-size:16px; }.pl-pricing { grid-template-columns:200px minmax(0,1fr); margin-top:20px; }.pl-pricing-shell { padding:15px 12px 15px 15px; border-radius:30px; }.pp-tiers { padding:6px; border-radius:20px; }.pl-tier { grid-template-columns:34px minmax(0,1fr) 110px; gap:9px; padding:7px 6px; }.pl-tier-icon { width:34px; height:35px; border-radius:11px; }.pl-tier-icon .pl-icon { width:25px; height:26px; }.pl-tier-label { font-size:15px; }.pl-tier-price { min-width:103px; min-height:33px; font-size:16px; padding:5px 10px; }.pl-tier-price-contact { font-size:14px; padding:5px 9px; }.pl-pricing-banner h2 { font-size:29px; }.pl-pricing-banner p { font-size:15px; }.pl-pricing-banner>.pl-icon { width:50px; height:52px; }.pl-pricing-art { height:175px; width:calc(100% + 30px); } }
@media(max-width:650px) { .pl-pricing { grid-template-columns:minmax(0,1fr); gap:15px; }.pl-pricing-banner { min-height:185px; align-items:flex-start; justify-content:center; padding:20px 47% 20px 24px; text-align:left; border-radius:24px; }.pl-pricing-banner>.pl-icon { width:40px; height:42px; margin-bottom:5px; }.pl-pricing-banner h2 { font-size:27px; }.pl-pricing-banner p { margin-top:8px; font-size:15px; }.pl-pricing-art { position:absolute; right:0; bottom:0; width:48%; height:170px; margin:0; }.pl-pricing-shell { padding:12px; border-radius:26px; }.pl-tier { min-height:51px; }.pl-tier-label { font-size:15px; }.pl-tier-price { min-width:120px; font-size:17px; }.pl-tier-price-contact { font-size:15px; }.pl-tier { grid-template-columns:38px minmax(0,1fr) 125px; }.pl-tier-icon { width:38px; } }
@media(max-width:420px) { .pp-plan { padding:28px 12px; }.pl-current { padding:22px 17px; }.pl-current h1,.pl-volume h2 { font-size:22px; }.pl-volume { padding:17px 13px 13px; }.pl-volume-header { padding-right:95px; gap:12px; }.pl-volume-art { width:118px; height:85px; top:8px; }.pl-volume-header p { font-size:14px; }.pl-volume-header .pl-tile { width:46px; height:47px; }.pl-volume-header .pl-tile .pl-icon { width:31px; height:33px; }.pl-volume-note { font-size:12px; padding:8px 9px; gap:8px; }.pl-tier { grid-template-columns:30px minmax(0,1fr) 95px; gap:7px; }.pl-tier-icon { width:30px; height:31px; border-radius:9px; }.pl-tier-icon .pl-icon { width:23px; height:25px; }.pl-tier-label { font-size:14px; letter-spacing:-.4px; }.pl-tier-price { min-width:92px; font-size:15px; padding:5px 7px; }.pl-tier-price-contact { font-size:13px; padding:5px 7px; }.pl-pricing-banner { padding-left:20px; } }
`;

export default function Plan() {
  const { orders } = useLoaderData<typeof loader>();
  const current =
    orders === null ? -1 : TIERS.findIndex((t) => orders <= t.max);
  return (
    <main className="pp-plan">
      <style>{STYLE}</style>
      <Link className="pl-settings-link" to="/app/settings">
        Settings
      </Link>
      <svg
        className="pl-page-wave"
        viewBox="0 0 900 160"
        preserveAspectRatio="none"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M0 140C280 130 300 140 402 47S662-10 920-20V160H0Z"
          fill="#85aaff"
        />
        <path
          d="M0 160C308 154 358 74 570 111S740 91 920 33V160Z"
          fill="#c9d9ff"
        />
      </svg>
      <svg
        className="pl-page-wave pl-page-wave-bottom"
        viewBox="0 0 900 160"
        preserveAspectRatio="none"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M0 140C280 130 300 140 402 47S662-10 920-20V160H0Z"
          fill="#85aaff"
        />
      </svg>
      <div className="pl-top">
        <section
          className="pl-surface pl-current"
          aria-labelledby="pl-current-heading"
        >
          <div className="pl-current-heading">
            <span className="pl-tile pl-crown-tile">
              <PlanIcon name="crown" />
            </span>
            <div>
              <h1 id="pl-current-heading">Your plan</h1>
              <p>Free during early access</p>
            </div>
          </div>
          <svg
            className="pl-card-wave"
            viewBox="0 0 500 110"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path
              d="M0 108C110 114 102 41 217 64S350 121 500 27V110H0Z"
              fill="#d2e0ff"
            />
            <path
              d="M144 110C299 116 326-11 500 31V110Z"
              fill="#79b1ff"
              opacity=".55"
            />
          </svg>
        </section>
        <section
          className="pl-surface pl-volume"
          aria-labelledby="pl-volume-heading"
        >
          <div className="pl-volume-header">
            <span className="pl-tile">
              <PlanIcon name="layers" />
            </span>
            <div>
              <h2 id="pl-volume-heading">Your volume</h2>
              <p>
                {orders === null
                  ? "Order count unavailable"
                  : `${orders.toLocaleString()} orders in the last 30 days`}
              </p>
            </div>
          </div>
          <img
            className="pl-volume-art"
            src="/images/plan-volume-orders.png"
            alt=""
            width="170"
            height="112"
          />
          {current >= 0 ? (
            <p className="pl-volume-note">
              <PlanIcon name="info" />
              <span>
                Your volume matches the{" "}
                <strong>{TIERS[current].label.toLowerCase()}</strong> plan.
                Nothing is charged while billing is in early access.
              </span>
            </p>
          ) : null}
        </section>
      </div>
      <section className="pl-pricing" aria-labelledby="pl-pricing-heading">
        <div className="pl-pricing-banner">
          <PlanIcon name="tag" />
          <h2 id="pl-pricing-heading">Pricing</h2>
          <p>Orders per month decide the plan</p>
          <img
            className="pl-pricing-art"
            src="/images/plan-pricing-growth.png"
            alt=""
            width="280"
            height="200"
          />
        </div>
        <div className="pl-pricing-shell">
          <ul className="pp-tiers">
            {TIERS.map((tier, index) => (
              <li
                className="pl-tier"
                key={tier.label}
                aria-current={index === current ? "true" : undefined}
              >
                <span className="pl-tier-icon">
                  <PlanIcon
                    name={
                      index === TIERS.length - 1
                        ? "support"
                        : index === current
                          ? "star"
                          : "box"
                    }
                  />
                </span>
                <span className="pl-tier-label">{tier.label}</span>
                <span
                  className={`pl-tier-price${index === TIERS.length - 1 ? " pl-tier-price-contact" : ""}`}
                >
                  {tier.price}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </main>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
