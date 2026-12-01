"use client";

import { useActionState } from "react";
import { signOut } from "../../signin/actions";
import styles from "./settings.module.css";

export function SignOutForm() {
  const [error, submit, pending] = useActionState(signOut, "");

  return (
    <form action={submit} className={styles.signOut}>
      <button type="submit" disabled={pending}>
        {pending ? "Signing out…" : "Sign out"}
      </button>
      <p role="status" hidden={!error}>
        {error}
      </p>
    </form>
  );
}
