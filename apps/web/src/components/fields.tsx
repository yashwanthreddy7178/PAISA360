// Labelled form fields built on shadcn/ui's Field, Input and NativeSelect. Each links its
// label, hint and error to the control, so screen readers read them together.
import { useId, type ComponentPropsWithRef, type ReactNode } from "react";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";

function describedBy(...ids: (string | undefined)[]) {
  return ids.filter(Boolean).join(" ") || undefined;
}

// The form's failure message is the alert. A field's error is read with its field, so it
// isn't announced as a second alert.
function ErrorText({ id, error }: { id: string; error?: string }) {
  return error ? (
    <FieldError id={id} role={undefined}>
      {error}
    </FieldError>
  ) : null;
}

type TextFieldProps = Omit<
  ComponentPropsWithRef<"input">,
  "children" | "type" | "aria-invalid"
> & {
  label: ReactNode;
  hint?: string;
  error?: string;
  type?:
    | "text"
    | "search"
    | "email"
    | "password"
    | "tel"
    | "url"
    | "number"
    | "month";
};

export function TextField({
  label,
  hint,
  error,
  id,
  type = "text",
  "aria-describedby": extra,
  ...props
}: TextFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = `${inputId}-error`;

  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
      {hint && <FieldDescription id={hintId}>{hint}</FieldDescription>}
      <Input
        {...props}
        id={inputId}
        type={type}
        aria-describedby={describedBy(extra, hintId, error && errorId)}
        aria-invalid={error ? true : undefined}
      />
      <ErrorText id={errorId} error={error} />
    </Field>
  );
}

export function DateField({
  label,
  name,
  error,
  hint,
  ...props
}: {
  label: string;
  name: string;
  error?: string;
  hint?: string;
  min?: string;
  max?: string;
  defaultValue?: string;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        type="date"
        name={name}
        required
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(hintId, error && `${id}-error`)}
        {...props}
      />
      {hint && <FieldDescription id={hintId}>{hint}</FieldDescription>}
      <ErrorText id={`${id}-error`} error={error} />
    </Field>
  );
}

export function SelectField({
  label,
  name,
  error,
  children,
  value,
  defaultValue,
  onChange,
}: {
  label: string;
  /** Leave out for a select that only drives the page, such as a picker. */
  name?: string;
  error?: string;
  children: ReactNode;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
}) {
  const id = useId();
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <NativeSelect
        id={id}
        name={name}
        value={value}
        defaultValue={defaultValue}
        onChange={onChange && ((event) => onChange(event.target.value))}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      >
        {children}
      </NativeSelect>
      <ErrorText id={`${id}-error`} error={error} />
    </Field>
  );
}
