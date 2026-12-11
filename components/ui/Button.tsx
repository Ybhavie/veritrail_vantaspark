import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

type Variant = "primary" | "glass" | "ghost" | "danger" | "success";

const base =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold transition duration-200 disabled:cursor-not-allowed disabled:opacity-70 focus-visible:outline-2";

const variants: Record<Variant, string> = {
  primary: "bg-accent text-white shadow-[0_8px_30px_-8px_rgba(237,36,157,0.7)] hover:brightness-110 active:scale-[0.98]",
  glass: "glass text-white hover:bg-white/15 active:scale-[0.98]",
  ghost: "text-soft hover:text-white hover:bg-white/10",
  danger: "bg-[#c2185b] text-white hover:brightness-110 active:scale-[0.98]",
  success: "bg-mint text-[#062b1d] hover:brightness-105 active:scale-[0.98]",
};

export function buttonClass(variant: Variant = "primary", extra = "") {
  return `${base} ${variants[variant]} ${extra}`;
}

export function Button({
  variant = "primary",
  className = "",
  ...props
}: ComponentProps<"button"> & { variant?: Variant }) {
  return <button className={buttonClass(variant, className)} {...props} />;
}

export function ButtonLink({
  href,
  variant = "primary",
  className = "",
  children,
}: {
  href: string;
  variant?: Variant;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link href={href} className={buttonClass(variant, className)}>
      {children}
    </Link>
  );
}
