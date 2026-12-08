"use client";

// What the workspace's edit dialogs share: saving through a server action, opening one
// modal dialog per page, and the date and select fields their forms use.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import type { ActionFailure, ActionResult } from "../../lib/forms";

// A failed or interrupted action resolves to a result, so the form keeps its input.
export async function attempt<E>(
  save: () => Promise<ActionResult<E>>,
): Promise<ActionResult<E>> {
  try {
    return await save();
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

/** Run a save in a transition, keeping its field errors and failure message. */
export function useSave<E extends object = Record<string, string>>(
  onDone: (message: string) => void,
  messages: Record<ActionFailure, string>,
) {
  const [pending, startTransition] = useTransition();
  const [errors, setErrors] = useState<E>({} as E);
  const [failure, setFailure] = useState("");

  function save(run: () => Promise<ActionResult<E>>, message: string) {
    setFailure("");
    startTransition(async () => {
      const result = await attempt(run);
      if (result.ok) {
        onDone(message);
        return;
      }
      setErrors(result.errors ?? ({} as E));
      setFailure(messages[result.reason]);
    });
  }

  return { pending, errors, setErrors, failure, setFailure, save };
}

/**
 * One modal dialog for a page. `open` shows it for an item, `finish` closes it with a
 * notice, and closing returns focus to whatever opened it. Spread `dialog` on the
 * `<dialog>` element.
 */
export function useDialog<T>() {
  const [editing, setEditing] = useState<T | null>(null);
  const [notice, setNotice] = useState("");
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (editing && !ref.current?.open) ref.current?.showModal();
  }, [editing]);

  const open = useCallback((next: T) => {
    opener.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setNotice("");
    setEditing(next);
  }, []);
  const close = useCallback(() => ref.current?.close(), []);
  const finish = useCallback((message: string) => {
    setNotice(message);
    ref.current?.close();
  }, []);
  const onClose = useCallback(() => {
    setEditing(null);
    if (opener.current?.isConnected) opener.current.focus();
  }, []);

  return {
    editing,
    notice,
    setNotice,
    open,
    close,
    finish,
    dialog: { ref, onClose },
  };
}

const EditorContext = createContext<{
  open: (item: unknown) => void;
  notice: string;
}>({ open: () => undefined, notice: "" });

/**
 * A page's edit dialog. Anything inside `children` opens it with `useOpenEditor`, and
 * `render` draws the form for the item opened.
 */
export function EditorDialog<T>({
  className,
  titleId,
  title,
  render,
  children,
}: {
  className?: string;
  titleId: string;
  title: (item: T) => string;
  render: (
    item: T,
    done: { finish: (message: string) => void; close: () => void },
  ) => ReactNode;
  children: ReactNode;
}) {
  const { editing, notice, open, close, finish, dialog } = useDialog<T>();
  const context = useMemo(
    () => ({ open: open as (item: unknown) => void, notice }),
    [open, notice],
  );
  return (
    <EditorContext.Provider value={context}>
      {children}
      <dialog {...dialog} className={className} aria-labelledby={titleId}>
        {editing !== null && (
          <>
            <h2 id={titleId}>{title(editing)}</h2>
            {render(editing, { finish, close })}
          </>
        )}
      </dialog>
    </EditorContext.Provider>
  );
}

/** Opens the enclosing `EditorDialog` for an item. */
export function useOpenEditor<T>() {
  return useContext(EditorContext).open as (item: T) => void;
}

/** What the last save did, announced to screen readers. */
export function EditorNotice({ className }: { className?: string }) {
  const { notice } = useContext(EditorContext);
  return (
    <p className={className} role="status">
      {notice}
    </p>
  );
}

export function Failure({
  message,
  className,
}: {
  message: string;
  className?: string;
}) {
  return message ? (
    <p className={className} role="alert">
      {message}
    </p>
  ) : null;
}

function FieldError({ id, error }: { id: string; error?: string }) {
  return error ? (
    <p id={`${id}-error`} className="ui-field-error">
      {error}
    </p>
  ) : null;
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
  return (
    <div className="ui-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="ui-input"
        type="date"
        name={name}
        required
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        {...props}
      />
      {hint && <p>{hint}</p>}
      <FieldError id={id} error={error} />
    </div>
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
  name: string;
  error?: string;
  children: ReactNode;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="ui-field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        className="ui-input"
        name={name}
        value={value}
        defaultValue={defaultValue}
        onChange={onChange && ((event) => onChange(event.target.value))}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      >
        {children}
      </select>
      <FieldError id={id} error={error} />
    </div>
  );
}
