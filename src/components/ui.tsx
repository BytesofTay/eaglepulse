import type { ButtonHTMLAttributes, ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
import type { Consent, Sentiment } from "@/lib/api";
import { CircleCheck, EyeOff } from "lucide-react";

export function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

export function Card({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cx(
        "rounded-lg border border-rule bg-card shadow-[0_1px_0_rgba(20,20,19,0.03)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Kicker({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <p
      className={cx(
        "text-[11px] font-semibold uppercase tracking-[0.14em] text-muted",
        className,
      )}
    >
      {children}
    </p>
  );
}

export function SectionHeading({
  kicker,
  title,
  aside,
}: {
  kicker: string;
  title: string;
  aside?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3 border-b border-ink pb-2">
      <div>
        <Kicker>{kicker}</Kicker>
        <h2 className="font-serif text-2xl font-bold leading-tight tracking-tight">
          {title}
        </h2>
      </div>
      {aside}
    </div>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost";
  loading?: boolean;
  icon?: ReactNode;
};

export function Button({
  variant = "primary",
  loading,
  icon,
  children,
  className,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60",
        variant === "primary" && "bg-accent text-white hover:brightness-110",
        variant === "secondary" &&
          "border border-rule bg-card text-ink hover:border-ink/40",
        variant === "ghost" && "text-muted hover:bg-black/[0.04] hover:text-ink",
        className,
      )}
    >
      {loading ? <LoaderCircle className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}

const SENTIMENT_STYLES: Record<Sentiment, string> = {
  positive: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  neutral: "bg-stone-100 text-stone-700 ring-stone-200",
  mixed: "bg-amber-50 text-amber-800 ring-amber-200",
  negative: "bg-rose-50 text-rose-800 ring-rose-200",
};

export function SentimentTag({ sentiment }: { sentiment: Sentiment }) {
  return (
    <span
      className={cx(
        "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ring-1 ring-inset",
        SENTIMENT_STYLES[sentiment],
      )}
    >
      {sentiment}
    </span>
  );
}

export function ConsentBadge({ consent }: { consent: Consent }) {
  return consent === "verified" ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 ring-1 ring-inset ring-emerald-200">
      <CircleCheck className="size-3" /> Consent Verified
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-600 ring-1 ring-inset ring-stone-200">
      <EyeOff className="size-3" /> Anonymous Only
    </span>
  );
}

export function AmberBadge({
  children,
  icon,
}: {
  children: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 ring-1 ring-inset ring-amber-300">
      {icon}
      {children}
    </span>
  );
}

export function EmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon: ReactNode;
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-rule bg-card/60 px-6 py-16 text-center">
      <div className="mb-3 text-muted">{icon}</div>
      <h3 className="font-serif text-xl font-semibold">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-muted">{body}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
