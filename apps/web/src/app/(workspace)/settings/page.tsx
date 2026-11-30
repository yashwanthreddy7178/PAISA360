import { FeatureScreen, type Feature } from "../feature-screen";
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
        ["Data export", "Download your records", "Export"],
        ["AI processing", "Optional · Off by default", "Disabled"],
      ],
    },
  ],
} satisfies Feature;

export default function SettingsPage() {
  return <FeatureScreen feature={feature} className={styles.screen} />;
}
