export type SibylLoaderState = "idle" | "listening" | "thinking" | "working" | "speaking";

export function SibylLoader({
  state = "thinking",
  size = 24,
  className,
  label
}: {
  state?: SibylLoaderState;
  size?: number;
  className?: string;
  /** Accessible label; omit when the surrounding text already says what is happening. */
  label?: string;
}) {
  return (
    <span
      className={`sibylLoader ${className ?? ""}`}
      data-state={state}
      style={{ width: size, height: size }}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    />
  );
}

/** Emblem plus a status line, centered: the standard Sibyl waiting state. */
export function SibylWaiting({
  message,
  size = 40,
  state = "thinking",
  className,
}: {
  message?: string;
  size?: number;
  state?: SibylLoaderState;
  className?: string;
}) {
  return (
    <div className={`sibylWaiting ${className ?? ""}`} role="status" aria-live="polite">
      <SibylLoader state={state} size={size} />
      {message ? <span className="sibylWaitingText">{message}</span> : null}
    </div>
  );
}

/** Full-screen waiting state. */
export function SibylSplash({ message }: { message?: string }) {
  return (
    <div className="sibylSplash">
      <SibylWaiting message={message} size={48} className="h-full" />
    </div>
  );
}
