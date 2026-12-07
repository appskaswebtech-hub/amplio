import { Children, isValidElement, useId } from "react";
import { Link } from "react-router";

export function GeneralIcon({ name }: { name: string }) {
  const shapes: Record<string, React.ReactNode> = {
    settings: (
      <>
        <path d="m17 2 4 4 6 1 1 6 4 4-4 4-1 6-6 1-4 4-4-4-6-1-1-6-4-4 4-4 1-6 6-1Z" />
        <circle cx="17" cy="17" r="6" />
      </>
    ),
    contact: (
      <>
        <circle cx="17" cy="9" r="6" />
        <path d="M4 31v-3c0-16 26-16 26 0v3" />
      </>
    ),
    store: (
      <>
        <path d="M5 15v17h24V15M13 32V21h9v11M4 4h26l3 10c-2 7-8 5-10 1-2 5-9 5-11 0-2 4-8 6-11-1Z" />
        <path d="M10 4 9 13M24 4l1 9" />
      </>
    ),
    notification: (
      <>
        <path d="M5 26h24l-3-5v-8a9 9 0 0 0-18 0v8ZM17 4V1M13 30c1 5 7 5 8 0" />
      </>
    ),
    standards: (
      <>
        <path d="M2 8h8m8 0h14M2 17h18m8 0h4M2 27h9m8 0h13" />
        <circle cx="14" cy="8" r="4" />
        <circle cx="24" cy="17" r="4" />
        <circle cx="15" cy="27" r="4" />
      </>
    ),
    question: (
      <>
        <circle cx="17" cy="17" r="14" />
        <path d="M12 12c0-8 15-7 11 1-2 3-6 3-6 8M17 26h.01" />
      </>
    ),
    billing: (
      <>
        <rect x="3" y="6" width="28" height="24" rx="3" />
        <path d="M3 13h28M9 22h7M24 22h1" />
      </>
    ),
    overview: (
      <>
        <path d="M7 3h14l8 8v21H7ZM21 3v9h8M12 18h12M12 24h12" />
      </>
    ),
    currency: (
      <>
        <ellipse cx="12" cy="17" rx="9" ry="3" />
        <path d="M3 17v12c0 4 18 4 18 0V17M3 23c0 4 18 4 18 0" />
        <ellipse cx="24" cy="5" rx="8" ry="3" />
        <path d="M16 5v7M32 5v19c0 2-3 3-7 3M22 12c4 1 8 0 10-1M24 19c3 0 6-1 8-2" />
      </>
    ),
    language: (
      <>
        <circle cx="17" cy="17" r="14" />
        <ellipse cx="17" cy="17" rx="6" ry="14" />
        <path d="M3 17h28M6 8h22M6 26h22" />
      </>
    ),
    clock: (
      <>
        <circle cx="17" cy="17" r="14" />
        <path d="M17 8v10l7 3" />
      </>
    ),
    info: (
      <>
        <circle cx="17" cy="17" r="14" />
        <path d="M17 15v11M17 9h.01" />
      </>
    ),
    edit: (
      <>
        <path d="m5 22-2 9 9-3L30 10l-6-6ZM20 8l6 6" />
      </>
    ),
    palette: (
      <>
        <path d="M17 3C-3 3-3 31 15 31c6 0 1-8 6-8h5C39 21 32 3 17 3Z" />
        <circle cx="11" cy="11" r="1.5" />
        <circle cx="20" cy="9" r="1.5" />
        <circle cx="27" cy="15" r="1.5" />
        <circle cx="7" cy="20" r="1.5" />
      </>
    ),
    location: (
      <>
        <path d="M27 13c0 8-10 19-10 19S7 21 7 13a10 10 0 1 1 20 0Z" />
        <circle cx="17" cy="13" r="4" />
      </>
    ),
    bars: <path d="M3 21h5v11H3zM14 12h5v20h-5zM25 3h5v29h-5z" />,
    delivery: (
      <>
        <path d="M2 7h19v18H2ZM21 14h7l5 7v4H21M26 14v7h7" />
        <circle cx="9" cy="27" r="4" />
        <circle cx="27" cy="27" r="4" />
      </>
    ),
    clipboard: (
      <>
        <rect x="5" y="7" width="23" height="26" rx="3" />
        <rect x="11" y="2" width="11" height="8" rx="2" />
        <path d="M11 17h12M11 23h12" />
      </>
    ),
    back: <path d="M30 17H5m10-10L5 17l10 10" />,
    "chart-line": <path d="M4 3v28h28M8 23l9-12 6 5 9-12" />,
    arrow: <path d="m12 6 11 11-11 11" />,
  };
  return (
    <svg
      className="gs-icon"
      viewBox="0 0 36 36"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {shapes[name] ?? shapes.settings}
    </svg>
  );
}
export function GeneralCard({
  heading,
  description,
  children,
}: {
  heading: string;
  description?: string;
  children: React.ReactNode;
}) {
  const icon =
    heading === "Brand Colors"
      ? "palette"
      : /Support savings/.test(heading)
        ? "bars"
        : heading === "Order status page"
          ? "delivery"
          : heading === "Link"
            ? "overview"
            : heading === "Contact Information"
              ? "contact"
              : heading === "Admin Notifications"
                ? "notification"
                : heading === "Upsell Window" ||
                    heading === "Time-of-day windows"
                  ? "clock"
                  : heading === "Countries without order editing"
                    ? "language"
                    : heading === "Sales channels without a hold"
                      ? "store"
                      : /Payment/.test(heading)
                        ? "billing"
                        : /Lock|Hidden/.test(heading)
                          ? "standards"
                          : heading === "App Standards"
                            ? "standards"
                            : heading === "Shop Information"
                              ? "store"
                              : "billing";
  return (
    <section className="gs-card">
      <div className="gs-card-heading">
        <span className="gs-icon-tile">
          <GeneralIcon name={icon} />
        </span>
        <div>
          <h2>{heading}</h2>
          {description ? <p>{description}</p> : null}
        </div>
      </div>
      <div className="gs-card-body">{children}</div>
    </section>
  );
}
export function GeneralRow({
  icon,
  title,
  text,
  href,
  commandFor,
  right,
  kind = "link",
}: {
  icon: string;
  title: string;
  text?: string;
  href?: string;
  commandFor?: string;
  right?: React.ReactNode;
  kind?: "edit" | "link" | "static";
}) {
  const content = (
    <div className="gs-row">
      <span className="gs-icon-tile gs-row-icon">
        <GeneralIcon
          name={
            icon === "question-circle"
              ? "question"
              : icon === "credit-card"
                ? "billing"
                : icon === "cash-dollar"
                  ? "overview"
                  : icon
          }
        />
      </span>
      <div className="gs-row-copy">
        <strong>{title}</strong>
        {text ? <span>{text}</span> : null}
      </div>
      <div className="gs-row-actions">
        {right}
        {kind === "link" ? <GeneralIcon name="arrow" /> : null}
        {kind === "edit" ? (
          <span className="gs-edit">
            <s-button
              variant="tertiary"
              accessibilityLabel={`Edit ${title}`}
              commandFor={commandFor}
            >
              <span className="gs-edit-content">
                <GeneralIcon name="edit" />
                Edit
              </span>
            </s-button>
          </span>
        ) : null}
      </div>
    </div>
  );
  return kind === "link" && commandFor ? (
    <s-clickable
      commandFor={commandFor}
      accessibilityLabel={title}
      borderRadius="large"
    >
      {content}
    </s-clickable>
  ) : kind === "link" && href ? (
    <Link className="gs-row-link" to={href}>
      {content}
    </Link>
  ) : (
    content
  );
}

export const GENERAL_STYLE = `
body:has(.pp-set-shell) { margin:0; min-height:100vh; background:radial-gradient(ellipse at 88% 9%,#e4e9ff66,transparent 45%),linear-gradient(115deg,#fff,#fafbff 60%,#f4f7ff); }
.pp-set-shell { box-sizing:border-box; position:relative; isolation:isolate; width:100%; max-width:1200px; margin:0 auto; padding:22px 24px 65px; color:#080b36; font:16px/1.4 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
.pp-set-shell *,.pp-set-shell *::before,.pp-set-shell *::after { box-sizing:border-box; }
.pp-set-shell .pp-set-grid { max-width:none; grid-template-columns:236px minmax(0,1fr); gap:27px; }
.pp-set-shell .pp-set-nav { position:sticky; top:20px; padding:18px 14px 20px; gap:2px; border:1px solid #d6dced; border-radius:21px; background:linear-gradient(120deg,#fff,#fdfdff); box-shadow:0 6px 12px #354a9e0c; }
.pp-set-shell .pp-set-nav-head { padding:0 6px 16px; margin:0 0 3px; border:0; }.pp-set-shell .pp-set-nav-head b { font-size:20px; font-weight:800; letter-spacing:-.6px; }.pp-set-shell .pp-set-nav-head span { display:block; font-size:18px; color:#17214c; margin-top:2px; }
.pp-set-shell .pp-set-nav .pp-nav-link { min-height:50px; padding:11px 12px; gap:14px; border-radius:13px; color:#12152a; font-size:15px; line-height:1.3; font-weight:550; border-bottom:1px solid #eef1f8; }.pp-set-shell .pp-set-nav .pp-nav-link[aria-current="page"] { color:#0751ff; background:linear-gradient(110deg,#e4eaff,#d8e1ff); font-weight:750; border-color:transparent; }.pp-set-shell .pp-set-nav .pp-nav-link:hover { background:#edf2ff; }.pp-set-shell .pp-set-nav .pp-nav-link> s-icon { flex:none; }
.pp-set-shell .pp-set-nav .pp-set-support { display:block; margin-top:23px; padding:12px 10px; border:1px solid #164dff; border-radius:14px; color:white; background:linear-gradient(110deg,#0747ff,#0734f5); box-shadow:0 3px 5px #1f55d624; font-size:16px; font-weight:600; }.pp-set-shell .pp-set-nav .pp-set-support[aria-disabled="true"] { opacity:.55; cursor:not-allowed; }
.gs-home { position:absolute; top:3px; right:24px; color:#4b5e8b; font-size:11px; text-decoration:none; }
.gs-page { position:relative; isolation:isolate; display:flex; flex-direction:column; gap:16px; min-width:0; }
.gs-wave { position:absolute; z-index:-1; right:-24px; top:-22px; width:80%; height:126px; pointer-events:none; mask-image:linear-gradient(to right,transparent,#000 32%); -webkit-mask-image:linear-gradient(to right,transparent,#000 32%); }
.gs-heading { display:flex; align-items:center; gap:18px; margin-bottom:10px; min-height:59px; }.gs-logo { width:59px; height:59px; display:grid; place-items:center; flex:none; border-radius:15px; background:linear-gradient(135deg,#0648ff,#172cff); border:1px solid #0845ff; box-shadow:0 4px 6px #2d59e71a,inset 0 1px 1px #5d86ff; }.gs-logo .gs-icon { color:white; width:37px; height:37px; }.gs-heading h1 { margin:0; font-size:28px; font-weight:800; letter-spacing:-.9px; line-height:1.15; }
.gs-icon { display:block; width:28px; height:28px; color:#0751ff; flex:none; }.gs-icon-tile { display:grid; place-items:center; width:46px; height:46px; border-radius:13px; background:linear-gradient(130deg,#edf0ff,#dbe2ff); flex:none; }.gs-card { min-width:0; padding:10px 16px 16px; border:1px solid #d0d7ed; border-top-color:#dce2f5; border-radius:21px; background:linear-gradient(115deg,#fff,#fdfdff); box-shadow:0 5px 8px #3e4b940d,inset 0 1px 1px #fff; }
.gs-card-heading { display:flex; align-items:center; gap:15px; margin:0 0 0 -7px; }.gs-card-heading h2 { margin:0; font-size:20px; font-weight:800; letter-spacing:-.6px; line-height:1.2; }.gs-card-heading p { margin:4px 0 10px; font-size:16px; line-height:1.35; color:#11162c; }.gs-card-body { display:flex; flex-direction:column; gap:12px; }
.gs-row {    margin-top: 20px; display:flex; align-items:center; gap:18px; min-height:68px; padding:9px 12px; border:1px solid #cbd5f4; border-radius:14px; background:linear-gradient(120deg,#fff,#fcfdff); }.gs-row-icon { width:57px; height:46px; border-radius:14px; }.gs-row-icon .gs-icon { width:30px; height:30px; }.gs-row-copy { flex:1; min-width:0; display:flex; flex-direction:column; gap:2px; }.gs-row-copy strong { font-size:15px; font-weight:750; letter-spacing:-.5px; line-height:1.25; }.gs-row-copy>span { font-size:16px; color:#18203f; line-height:1.4; }.gs-row-actions { display:flex; align-items:center; flex:none; gap:13px; }.gs-row-actions>.gs-icon { width:21px; height:21px; color:#00186d; }.gs-row-link { color:inherit; text-decoration:none; border-radius:14px; }.gs-row-link:hover .gs-row { background:#f5f8ff; }
.gs-edit { display:inline-flex; border:1px solid #164aff; border-radius:24px; background:linear-gradient(#fff,#f8faff); overflow:hidden; box-shadow:0 2px 3px #2d59e70b; }.gs-edit-content { display:inline-flex; align-items:center; gap:8px; color:#0751ff; font-size:16px; font-weight:700; }.gs-edit-content .gs-icon { width:20px; height:20px; }
.gs-standard-fields { display:flex; flex-direction:column; gap:13px; padding:7px 3px 4px; }.gs-standard-row { display:grid; grid-template-columns:175px minmax(0,1fr); gap:15px; align-items:center; }.gs-standard-row>span { font-size:18px; font-weight:750; letter-spacing:-.4px; }.gs-standard-control { display:flex; align-items:center; min-width:0; min-height:41px; gap:16px; padding:7px 15px; border:1px solid #adbcdc; border-radius:15px; background:linear-gradient(#fff,#fdfdff); box-shadow:0 2px 3px #354a9e08; }.gs-standard-control>.gs-icon { width:23px; height:23px; color:#171d34; }.gs-standard-control input,.gs-standard-control select { width:100%; min-width:0; border:0; background:transparent; color:#101528; font:550 17px/1.3 Inter,sans-serif; padding:0; appearance:auto; }.gs-standard-control select:disabled { opacity:1; -webkit-text-fill-color:#101528; cursor:not-allowed; }.gs-standard-control input:read-only { cursor:default; }
.gs-current-time { display:flex; align-items:center; gap:13px; margin:2px 3px 2px; padding:9px 14px; border-radius:11px; background:linear-gradient(105deg,#e8ecff,#dfe6ff); color:#0738ed; font-size:16px; }.gs-current-time .gs-icon { width:23px; height:23px; }.gs-current-time strong { font-weight:750; }
.gs-coming { display:inline-flex; align-items:center; justify-content:center; padding:8px 16px; border-radius:22px; background:linear-gradient(#e5eaff,#d6dfff); color:#0745f5; font-size:15px; font-weight:750; }.gs-add-card { border:0; border-radius:22px; padding:9px 20px; background:linear-gradient(#eff1f8,#e5e9f4); color:#7b859f; font:700 15px/1.2 Inter,sans-serif; cursor:not-allowed; }
.pp-set-shell :is(a,button,input,select):focus-visible { outline:3px solid #0751ff; outline-offset:3px; }
@media(max-width:1000px) { .pp-set-shell { padding:20px 18px 40px; }.pp-set-shell .pp-set-grid { grid-template-columns:210px minmax(0,1fr); gap:20px; }.pp-set-shell .pp-set-nav .pp-nav-link { font-size:14px; gap:10px; }.gs-card-heading h2 { font-size:18px; }.gs-standard-row { grid-template-columns:125px minmax(0,1fr); gap:12px; }.gs-standard-row>span { font-size:16px; }.gs-standard-control { gap:11px; }.gs-standard-control input,.gs-standard-control select { font-size:15px; }.gs-row-copy strong { font-size:15px; }.gs-row-copy>span,.gs-card-heading p { font-size:14px; }.gs-row { gap:12px; }.gs-row-icon { width:47px; }.gs-coming { font-size:13px; padding:7px 12px; }.gs-add-card { padding:8px 13px; font-size:13px; } }
@media(max-width:760px) { .pp-set-shell { padding:16px 14px 30px; }.pp-set-shell .pp-set-grid { grid-template-columns:minmax(0,1fr); gap:20px; }.pp-set-shell .pp-set-nav { position:static; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); padding:13px; gap:5px; }.pp-set-shell .pp-set-nav-head { grid-column:1/-1; padding:0 4px 6px; }.pp-set-shell .pp-set-nav-head b { font-size:17px; }.pp-set-shell .pp-set-nav-head span { font-size:14px; }.pp-set-shell .pp-set-nav .pp-set-support { grid-column:1/-1; margin-top:6px; }.gs-heading { margin-bottom:0; gap:14px; }.gs-heading h1 { font-size:25px; }.gs-wave { right:-14px; width:78%; opacity:.5; }.gs-card-heading h2 { font-size:17px; }.gs-row-actions { gap:8px; }.gs-current-time { font-size:14px; }.gs-row { flex-wrap:wrap; }.gs-row-copy { min-width:140px; } }
@media(max-width:460px) { .gs-card { padding:10px 12px 14px; }.gs-card-heading { gap:11px; margin-left:0; }.gs-card-heading h2 { font-size:15px; }.gs-icon-tile { width:39px; height:39px; }.gs-row-icon { width:44px; }.gs-standard-row { grid-template-columns:minmax(0,1fr); gap:6px; }.gs-standard-row>span { font-size:15px; }.gs-standard-control { min-height:40px; }.gs-row-copy>span { font-size:13px; }.gs-row-copy strong { font-size:14px; }.gs-row-actions { margin-left:auto; }.gs-edit-content { font-size:14px; }.gs-current-time { align-items:flex-start; gap:9px; font-size:13px; } }
`;

export function ThemeSettingsHeading({
  children,
  icon = "edit",
}: {
  children: React.ReactNode;
  icon?: string;
}) {
  return (
    <header className="gs-heading">
      <span className="gs-logo">
        <GeneralIcon name={icon} />
      </span>
      <h1>{children}</h1>
    </header>
  );
}

export function SettingsText({
  children,
  type,
  color,
  tone,
  slot,
}: {
  children?: React.ReactNode;
  type?: "strong";
  color?: "subdued";
  tone?: "critical";
  slot?: string;
}) {
  return (
    <span
      slot={slot}
      className={`gs-post-text${type === "strong" ? " gs-post-strong" : ""}${color === "subdued" ? " gs-post-muted" : ""}${tone === "critical" ? " gs-post-critical" : ""}`}
    >
      {children}
    </span>
  );
}
export function SettingsField({
  label,
  value,
  defaultValue,
  name,
  placeholder,
  onInput,
}: {
  label: string;
  value?: string;
  defaultValue?: string;
  name?: string;
  placeholder?: string;
  onInput?: (event: React.FormEvent<HTMLInputElement>) => void;
}) {
  const id = useId();
  return (
    <div className="gs-post-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        name={name}
        value={value}
        defaultValue={defaultValue}
        placeholder={placeholder}
        onInput={onInput}
      />
    </div>
  );
}

export function SettingsSelect({
  label,
  value,
  onChange,
  children,
  details,
}: {
  label: string;
  value: string;
  onChange: (event: React.ChangeEvent<HTMLSelectElement>) => void;
  children?: React.ReactNode;
  details?: React.ReactNode;
}) {
  const id = useId();
  return (
    <div className="gs-post-field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        onChange={onChange}
        aria-describedby={details ? id + "-details" : undefined}
      >
        {children}
      </select>
      {details ? (
        <span className="gs-post-field-details" id={id + "-details"}>
          {details}
        </span>
      ) : null}
    </div>
  );
}
export function SettingsButton({
  children,
  onClick,
  disabled,
  variant,
  icon,
  accessibilityLabel,
}: {
  children?: React.ReactNode;
  onClick: React.MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  variant?: "primary" | "tertiary";
  icon?: string;
  accessibilityLabel?: string;
}) {
  return (
    <button
      type="button"
      className={`gs-post-button${variant === "primary" ? " gs-post-button-primary" : ""}${variant === "tertiary" ? " gs-post-button-tertiary" : ""}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={accessibilityLabel}
    >
      {icon ? (
        icon === "clipboard" ? (
          <GeneralIcon name="clipboard" />
        ) : icon === "delete" ? (
          <svg
            className="gs-icon"
            viewBox="0 0 32 32"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M5 8h22M12 8V3h8v5M9 8l1 21h12l1-21M14 14v9M19 14v9" />
          </svg>
        ) : (
          <svg
            className="gs-icon"
            viewBox="0 0 32 32"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M16 4v24M4 16h24" />
          </svg>
        )
      ) : null}
      {children}
    </button>
  );
}
export function SettingsToggle({
  label,
  checked,
  onChange,
  labelAccessibilityVisibility,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
  labelAccessibilityVisibility?: string;
}) {
  return (
    <div className="gs-post-toggle-row">
      {labelAccessibilityVisibility !== "exclusive" ? (
        <span>{label}</span>
      ) : null}
      <button
        type="button"
        className="gs-post-switch"
        role="switch"
        aria-label={label}
        aria-checked={checked}
        onClick={onChange}
      >
        <span />
      </button>
    </div>
  );
}
interface SettingsChoiceProps {
  value: string;
  children?: React.ReactNode;
}
export function SettingsChoice({ children }: SettingsChoiceProps) {
  return <>{children}</>;
}
export function SettingsChoices({
  label,
  values,
  onChange,
  children,
  labelAccessibilityVisibility,
}: {
  label: string;
  values: string[];
  onChange: (event: { currentTarget: { values: string[] } }) => void;
  children?: React.ReactNode;
  labelAccessibilityVisibility?: string;
}) {
  const id = useId();
  return (
    <div className="gs-post-choices" role="radiogroup" aria-label={label}>
      {labelAccessibilityVisibility !== "exclusive" ? (
        <strong>{label}</strong>
      ) : null}
      {Children.toArray(children)
        .filter(isValidElement<SettingsChoiceProps>)
        .map((choice) => {
          const parts = Children.toArray(choice.props.children);
          const details = parts.filter(
            (part) =>
              isValidElement<{ slot?: string }>(part) &&
              part.props.slot === "details",
          );
          const body = parts.filter(
            (part) =>
              !isValidElement<{ slot?: string }>(part) ||
              part.props.slot !== "details",
          );
          return (
            <label
              className="gs-post-choice"
              key={choice.props.value}
              data-selected={values.includes(choice.props.value)}
            >
              <input
                type="radio"
                name={id}
                value={choice.props.value}
                checked={values.includes(choice.props.value)}
                onChange={() =>
                  onChange({ currentTarget: { values: [choice.props.value] } })
                }
                aria-label={
                  typeof body[0] === "string"
                    ? body[0].trim()
                    : choice.props.value
                }
              />
              <span>
                <strong>{body}</strong>
                {details.length ? (
                  <span className="gs-post-choice-details">{details}</span>
                ) : null}
              </span>
            </label>
          );
        })}
    </div>
  );
}
export function SettingsNotice({
  children,
  tone,
}: {
  children?: React.ReactNode;
  tone: "info" | "warning";
}) {
  return (
    <div
      className={`gs-post-notice${tone === "warning" ? " gs-post-notice-warning" : ""}`}
      role={tone === "warning" ? "note" : "status"}
    >
      <GeneralIcon name="info" />
      <span>{children}</span>
    </div>
  );
}

export const POST_STYLE = `
.gs-post-page { gap:16px; }.gs-post-page .gs-heading { margin-bottom:10px; }.gs-post-page .gs-heading h1 { font-size:28px; }.gs-post-page .gs-card-heading h2 { font-size:20px; }.gs-post-page .gs-card-heading p { margin-bottom:9px; font-size:14px; line-height:1.5; color:#344468; }.gs-post-page .gs-card-body { gap:13px; }.gs-post-page .gs-row-copy strong { font-size:16px; }.gs-post-page .gs-row-copy>span { font-size:14px; }.gs-post-page .gs-card { padding:13px 17px 18px; }.gs-post-page .gs-card-heading { margin-bottom:9px; }.gs-post-page .gs-post-rows { padding-top:17px; }
.gs-post-text { display:inline; color:#17284c; font-size:14px; line-height:1.5; }.gs-post-strong { font-weight:750; color:#0c1743; }.gs-post-muted { color:#4a5c7c; }.gs-post-critical { color:#bd1550; }
.gs-post-field { display:flex; flex-direction:column; gap:6px; width:100%; min-width:0; }.gs-post-field>label { font-size:13px; font-weight:700; color:#152448; }.gs-post-field>input,.gs-post-field>select { width:100%; min-width:0; min-height:39px; border:1px solid #b6c7e5; border-radius:11px; padding:8px 11px; color:#152448; background:linear-gradient(#fff,#f9fbff); box-shadow:0 2px 3px #354a9e0b; font:14px/1.4 Inter,sans-serif; }.gs-post-field>input::placeholder { color:#71809b; opacity:1; }.gs-post-field-details { font-size:12px; line-height:1.5; color:#50607d; }
.gs-post-button { display:inline-flex; align-items:center; justify-content:center; gap:7px; min-height:38px; border:1px solid #b7c9f1; border-radius:12px; padding:8px 14px; color:#0751db; background:linear-gradient(#fff,#f0f5ff); box-shadow:0 3px 5px #2b58a91a; font:700 13px/1.3 Inter,sans-serif; cursor:pointer; }.gs-post-button .gs-icon { width:19px; height:19px; color:inherit; }.gs-post-button:hover { background:#e8f1ff; }.gs-post-button-primary { border-color:#0751ff; color:white; background:linear-gradient(#168bff,#0751ff 65%,#003acb); box-shadow:0 4px 6px #2b58a92b; }.gs-post-button-primary:hover { background:linear-gradient(#087aff,#0038d2); }.gs-post-button-tertiary { min-height:32px; padding:6px 8px; box-shadow:none; }.gs-post-button:disabled { opacity:.5; cursor:not-allowed; }
.gs-post-notice { display:flex; align-items:flex-start; gap:12px; padding:13px; border:1px solid #d6e5ff; border-radius:13px; background:linear-gradient(115deg,#edf5ff,#e7efff); color:#23417d; font-size:13px; line-height:1.5; }.gs-post-notice .gs-icon { width:22px; height:22px; margin-top:1px; }.gs-post-notice-warning { background:#fff8e8; border-color:#f3e2b8; color:#6f5014; }.gs-post-notice-warning .gs-icon { color:#b57a0d; }
.gs-post-choice { display:flex; align-items:flex-start; gap:13px; padding:11px 12px; border:1px solid transparent; border-radius:12px; cursor:pointer; }.gs-post-choice[data-selected="true"] { border-color:#d4dfff; background:linear-gradient(105deg,#edf3ff,#e0e8ff); }.gs-post-choice input { appearance:none; flex:none; width:20px; height:20px; margin:2px 0 0; border:1.5px solid #96a8c6; border-radius:50%; background:#fff; cursor:pointer; }.gs-post-choice input:checked { border:6px solid #0751ed; }.gs-post-choice:has(input:focus-visible) { outline:2px solid #0751ff; outline-offset:2px; }.gs-post-choice strong { display:block; font-size:14px; line-height:1.4; font-weight:750; }.gs-post-choice-details { display:block; margin-top:3px; }.gs-post-choice-details .gs-post-text { font-size:13px; color:#3c5076; }
.gs-post-toggle-row { display:flex; align-items:center; justify-content:space-between; gap:16px; font-size:14px; color:#17284c; }.gs-post-switch { position:relative; width:43px; height:24px; padding:0; flex:none; border:0; border-radius:20px; background:#b1bfd5; box-shadow:inset 0 1px 2px #60728d33; cursor:pointer; }.gs-post-switch>span { position:absolute; left:3px; top:3px; width:18px; height:18px; border-radius:50%; background:#fff; box-shadow:0 2px 3px #3b527b44; transition:transform .15s; }.gs-post-switch[aria-checked="true"] { background:linear-gradient(100deg,#008cff,#0751ff); }.gs-post-switch[aria-checked="true"]>span { transform:translateX(19px); }
.gs-post-page .pp-inline-form { gap:10px; }.gs-post-page .pp-inline-form>div { max-width:100%; }.gs-post-page .pp-chiplist { gap:8px; }.gs-post-page .pp-chiplist s-clickable-chip { color:#0751db; }
@media(max-width:1000px) { .gs-post-page .gs-heading h1 { font-size:25px; }.gs-post-page .gs-card-heading h2 { font-size:18px; }.gs-post-page .gs-card-heading p { font-size:13px; }.gs-post-page .gs-row-copy strong { font-size:15px; }.gs-post-page .gs-row-copy>span { font-size:13px; }.gs-post-page .gs-card { padding:12px 14px 15px; } }
@media(max-width:460px) { .gs-post-page .gs-heading h1 { font-size:23px; }.gs-post-page .gs-card-heading h2 { font-size:17px; }.gs-post-page .gs-card-heading { gap:10px; }.gs-post-page .gs-card { padding:12px; }.gs-post-choice { padding:9px; gap:10px; }.gs-post-text { font-size:13px; }.gs-post-page .pp-inline-form { align-items:stretch; }.gs-post-page .pp-inline-form>.gs-post-button { align-self:flex-end; } }
@media(prefers-reduced-motion:reduce) { .gs-post-switch>span { transition:none; } }
`;

export function SettingsWave() {
  return (
    <svg
      className="gs-wave"
      viewBox="0 0 900 140"
      preserveAspectRatio="none"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M-20 140C246 132 285 59 410 86S575 67 671 10 795-13 920-20V140Z"
        fill="#bac6ff"
        opacity=".5"
      />
    </svg>
  );
}
