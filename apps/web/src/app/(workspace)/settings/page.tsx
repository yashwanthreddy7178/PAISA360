import { FeatureScreen, type Feature } from "../feature-screen";
import { SignOutForm } from "./sign-out-form";
import styles from "./settings.module.css";

export const metadata = { title: "Settings | Paisa360" };

const feature = {
  title: "Settings",
  description: "Manage preferences, privacy and connections",
  action: "Save changes",
  sections: [
    {
      title: "General preferences",
      rows: [
        ["Base currency", "Display consolidated values", "USD"],
        ["Secondary currency", "Preserve original INR values", "INR"],
        ["Time zone", "Financial effective dates", "America/Phoenix"],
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
