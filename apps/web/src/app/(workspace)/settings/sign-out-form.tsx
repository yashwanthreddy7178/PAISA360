"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { signOut } from "../../signin/actions";
import styles from "./settings.module.css";

export function SignOutForm() {
  const [error, submit, pending] = useActionState(signOut, "");

  return (
    <form action={submit} className={styles.signOut}>
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? "Signing out…" : "Sign out"}
      </Button>
      <p role="status" hidden={!error}>
        {error}
      </p>
    </form>
  );
}
