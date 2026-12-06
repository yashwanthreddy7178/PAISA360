"use client";

import { useActionState } from "react";
import { signIn } from "./actions";
import styles from "./signin.module.css";

export function SignInForm() {
  const [error, submit, pending] = useActionState(signIn, "");
  return (
    <form className={styles.form} action={submit}>
      <label>
        Email
        <input
          name="email"
          type="email"
          autoComplete="username"
          maxLength={254}
          required
        />
      </label>
      <label>
        Password
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          maxLength={1024}
          required
        />
      </label>
      <p role="status" hidden={!error}>
        {error}
      </p>
      <button type="submit" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
