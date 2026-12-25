/** Simple geometric pin mark for 約哪見: solid civic-map pin with two small meeting dots. */
export default function BrandMark({ size = 18 }: { size?: number }) {
  return (
    <svg
      className="brand-mark"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9.5" fill="var(--brand-mark-bg, #C83E2B)" />
      <circle cx="9.2" cy="12" r="2.2" fill="#FFFFFF" />
      <circle cx="14.8" cy="12" r="2.2" fill="#FFFFFF" fillOpacity="0.62" />
    </svg>
  );
}
