export function Mark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className={`brandMark ${className ?? ""}`}
      src="/brand/zenith.png"
      width={size}
      height={size}
      alt="Zenith"
    />
  );
}
