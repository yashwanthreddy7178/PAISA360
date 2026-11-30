import { useId, type ComponentPropsWithRef, type ReactNode } from "react";

type ButtonProps = ComponentPropsWithRef<"button">;

export function Button({ type = "button", className, ...props }: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      className={className ? `ui-button ${className}` : "ui-button"}
    />
  );
}

type TextFieldProps = Omit<
  ComponentPropsWithRef<"input">,
  "children" | "type" | "aria-invalid"
> & {
  label: ReactNode;
  hint?: string;
  error?: string;
  type?: "text" | "search" | "email" | "password" | "tel" | "url";
};

export function TextField({
  label,
  hint,
  error,
  id,
  className,
  type = "text",
  "aria-describedby": describedBy,
  ...props
}: TextFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const descriptionIds = [describedBy, hintId, errorId].filter(Boolean);

  return (
    <div className="ui-field">
      <label htmlFor={inputId}>{label}</label>
      {hintId && <p id={hintId}>{hint}</p>}
      <input
        {...props}
        id={inputId}
        type={type}
        className={className ? `ui-input ${className}` : "ui-input"}
        aria-describedby={descriptionIds.join(" ") || undefined}
        aria-invalid={errorId ? true : undefined}
      />
      {errorId && (
        <p id={errorId} className="ui-field-error">
          {error}
        </p>
      )}
    </div>
  );
}
