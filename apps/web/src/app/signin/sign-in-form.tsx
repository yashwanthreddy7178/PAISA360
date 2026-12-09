"use client";

import { useActionState } from "react";
import { TextField } from "@/components/fields";
import { Button } from "@/components/ui/button";
import { signIn } from "./actions";

export function SignInForm() {
  const [error, submit, pending] = useActionState(signIn, "");
  return (
    <form className="grid gap-4" action={submit}>
      <TextField
        label="Email"
        name="email"
        type="email"
        autoComplete="username"
        maxLength={254}
        required
      />
      <TextField
        label="Password"
        name="password"
        type="password"
        autoComplete="current-password"
        maxLength={1024}
        required
      />
      <p role="status" hidden={!error} className="text-sm text-destructive">
        {error}
      </p>
      <Button type="submit" size="lg" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}
