import { FeatureScreen, type Feature } from "../_shell/feature-screen";
import { SignOutForm } from "./sign-out-form";
import styles from "./settings.module.css";

export const metadata = { title: "Settings | Paisa360" };

const feature = {
  title: "Settings",
  description: "Manage preferences, privacy and connections",
  sections: [
    {
      title: "General preferences",
      // Facts about how Paisa360 works today. Saved preferences need an API first.
      rows: [
        [
          "Currencies",
          "Amounts stay in their original currency. Choose USD or INR on Overview and Reports.",
          "USD · INR",
        ],
        [
          "Dates",
          "Months and report periods use Coordinated Universal Time. Bill reminders use each bill's own time zone.",
          "UTC",
        ],
        ["Appearance", "Theme", "Light"],
      ],
    },
    {
      title: "Security and privacy",
      rows: [
        [
          "Bank connections",
          "Manage consent and revocation",
          "Manage",
          "/accounts",
        ],
        [
          "Data export",
          "Download your records as CSV",
          "Download CSV",
          "/settings/export?format=csv",
          true,
        ],
        [
          "Data export",
          "Download your records as JSON",
          "Download JSON",
          "/settings/export?format=json",
          true,
        ],
        ["AI processing", "Optional · Off by default", "Disabled"],
      ],
    },
  ],
} satisfies Feature;

export default function SettingsPage() {
  return (
    <>
      <FeatureScreen feature={feature} className={styles.screen} />
      <SignOutForm />
    </>
  );
}
