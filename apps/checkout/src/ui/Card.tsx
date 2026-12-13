import type { HTMLAttributes, ReactNode } from "react";

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  elevated?: boolean;
  interactive?: boolean;
  selected?: boolean;
  children?: ReactNode;
}

function join(...parts: Array<string | false | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/** Reusable card surface with optional elevation + interactive states. */
export function Card({
  elevated = false,
  interactive = false,
  selected = false,
  className,
  children,
  ...rest
}: CardProps) {
  return (
    <div
      className={join(
        "ui-card",
        elevated && "ui-card--elevated",
        interactive && "ui-card--interactive",
        selected && "is-selected",
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
}

export function CardHeader({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={join("ui-card__header", className)} {...rest}>
      {children}
    </div>
  );
}

export function CardBody({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={join("ui-card__body", className)} {...rest}>
      {children}
    </div>
  );
}

export function CardFooter({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={join("ui-card__footer", className)} {...rest}>
      {children}
    </div>
  );
}
