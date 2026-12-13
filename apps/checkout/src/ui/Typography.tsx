import type { ElementType, HTMLAttributes, ReactNode } from "react";

export interface HeadingProps extends HTMLAttributes<HTMLElement> {
  as?: ElementType;
  children: ReactNode;
}

/** Semantic heading with the shared type voice. Defaults to <h2>. */
export function Heading({ as: As = "h2", className, children, ...rest }: HeadingProps) {
  return (
    <As className={["ui-heading", className].filter(Boolean).join(" ")} {...rest}>
      {children}
    </As>
  );
}

export function Eyebrow({ className, children, ...rest }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span className={["ui-eyebrow", className].filter(Boolean).join(" ")} {...rest}>
      {children}
    </span>
  );
}

export function Text({ className, children, ...rest }: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p className={["ui-text", className].filter(Boolean).join(" ")} {...rest}>
      {children}
    </p>
  );
}
