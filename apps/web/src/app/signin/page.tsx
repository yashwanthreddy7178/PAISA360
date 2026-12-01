import { SignInForm } from "./sign-in-form";
import styles from "./signin.module.css";

export const metadata = { title: "Sign in | Paisa360" };

export default function SignInPage() {
  return (
    <main className={styles.screen}>
      <section className={styles.panel} aria-labelledby="signin-title">
        <p className={styles.brand}>paisa360</p>
        <h1 id="signin-title">Sign in</h1>
        <SignInForm />
      </section>
    </main>
  );
}
