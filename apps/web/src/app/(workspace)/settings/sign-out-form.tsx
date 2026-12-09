"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { signOut } from "../../signin/actions";

export function SignOutForm() {
  const [error, submit, pending] = useActionState(signOut, "");

  return (
    <form action={submit} className="my-4">
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? "Signing out…" : "Sign out"}
      </Button>
      <p
        role="status"
        hidden={!error}
        className="mt-2 text-sm text-destructive"
      >
        {error}
      </p>
    </form>
  );
}
