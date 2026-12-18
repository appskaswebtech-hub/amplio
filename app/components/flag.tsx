/**
 * 4:3 country flag, as a plain image from /flags/<code> (app/routes/flags.$code.tsx).
 * Emoji flags show as plain letters on Windows, so we use images. An <img>
 * with its own size needs no stylesheet, so it also shows inside Polaris
 * components (e.g. chips in a radio option). Decorative: always place the
 * country name next to it.
 */
export function Flag({ code }: { code: string }) {
  const c = code.toLowerCase();
  if (!/^[a-z]{2}(-[a-z]+)?$/.test(c)) return null;
  return (
    <img
      src={`/flags/${c}`}
      alt=""
      aria-hidden="true"
      width={16}
      height={12}
      style={{
        display: "inline-block",
        flexShrink: 0,
        borderRadius: 2,
        objectFit: "cover",
      }}
    />
  );
}
