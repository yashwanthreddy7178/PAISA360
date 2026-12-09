"use client";

// What the workspace's edit dialogs share: saving through a server action, and opening
// one shadcn/ui dialog per page.
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StatusLine } from "@/components/feedback";
import type { ActionFailure, ActionResult } from "@/lib/forms";
import { cn } from "@/lib/utils";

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
 * notice, and closing returns focus to whatever opened it. Spread `dialog` on shadcn's
 * `<Dialog>`. `editing` keeps the last item while the dialog animates closed.
 */
export function useDialog<T>() {
  const [editing, setEditing] = useState<T | null>(null);
  const [isOpen, setOpen] = useState(false);
  const [notice, setNotice] = useState("");

  const open = useCallback((next: T) => {
    setNotice("");
    setEditing(next);
    setOpen(true);
  }, []);
  const close = useCallback(() => setOpen(false), []);
  const finish = useCallback((message: string) => {
    setNotice(message);
    setOpen(false);
  }, []);

  return {
    editing,
    notice,
    setNotice,
    open,
    close,
    finish,
    dialog: { open: isOpen, onOpenChange: setOpen },
  };
}

/**
 * The modal for a page's `useDialog`: a shadcn/ui dialog with a title, which scrolls
 * when its form is taller than the screen. Keep it mounted, so it can animate closed.
 */
export function PageDialog({
  dialog,
  title,
  className,
  onCloseAutoFocus,
  children,
}: {
  dialog: ReturnType<typeof useDialog>["dialog"];
  title: string;
  className?: string;
  /** Call `event.preventDefault()` and focus something else instead of the opener. */
  onCloseAutoFocus?: (event: Event) => void;
  children: ReactNode;
}) {
  return (
    <Dialog {...dialog}>
      <DialogContent
        className={cn(
          "max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg",
          className,
        )}
        aria-describedby={undefined}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold">{title}</DialogTitle>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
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
  title,
  render,
  children,
}: {
  className?: string;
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
      <PageDialog
        dialog={dialog}
        title={editing === null ? "" : title(editing)}
        className={className}
      >
        {editing !== null && render(editing, { finish, close })}
      </PageDialog>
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
  return <StatusLine className={className}>{notice}</StatusLine>;
}

/** Why a save failed. An alert, so screen readers announce it. */
export function Failure({
  message,
  className,
}: {
  message: string;
  className?: string;
}) {
  return message ? (
    <Alert variant="destructive" className={className}>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  ) : null;
}
