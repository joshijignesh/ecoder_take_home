import type { InputHTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "@/utils/cn";

interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string;
  hint?: string;
  icon?: ReactNode;
  ref?: Ref<HTMLInputElement>;
}

// React 19: ref is just a prop here, no forwardRef needed — lets React Hook Form's register() wire
// straight through.
export function TextField({
  label,
  error,
  hint,
  icon,
  className,
  id,
  ref,
  ...props
}: TextFieldProps) {
  const inputId = id ?? props.name;
  const describedBy = error
    ? `${inputId}-error`
    : hint
      ? `${inputId}-hint`
      : undefined;

  return (
    <div className="space-y-1.5">
      <label htmlFor={inputId} className="block text-sm font-medium text-foreground">
        {label}
      </label>
      <div className="relative">
        {icon ? (
          <span
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted [&>svg]:size-4"
            aria-hidden
          >
            {icon}
          </span>
        ) : null}
        <input
          ref={ref}
          id={inputId}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cn(
            "h-10 w-full rounded-lg border bg-surface px-3 text-sm text-foreground shadow-sm",
            "placeholder:text-muted transition-colors",
            "focus:border-accent focus:outline-none",
            icon ? "pl-9" : "",
            error ? "border-danger" : "border-border-strong",
            className,
          )}
          {...props}
        />
      </div>
      {error ? (
        <p id={`${inputId}-error`} className="text-xs text-danger-foreground">
          {error}
        </p>
      ) : hint ? (
        <p id={`${inputId}-hint`} className="text-xs text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
