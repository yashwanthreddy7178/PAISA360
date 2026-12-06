import { FeatureScreen, type Feature } from "../feature-screen";
import styles from "./income.module.css";

export const metadata = { title: "Income | Paisa360" };

const feature = {
  title: "Income and payroll",
  description: "Track expected and received payments",
  action: "Add income",
  actionHref: "/finance#payroll",
  metrics: [
    ["Received", "$4,900", "November"],
    ["Expected", "$2,450", "Next paycheck"],
    ["Pending", "$2,450", "Not yet received"],
  ],
  sections: [
    {
      title: "Payroll activity",
      rows: [
        ["November pay period", "Received · Nov 28", "$2,450"],
        ["November pay period", "Received · Nov 14", "$2,450"],
        ["December pay period", "Expected · Dec 05", "$2,450"],
      ],
    },
    {
      title: "Payroll assumptions",
      paragraphs: [
        "Track gross pay, deductions, expected payment date and actual receipt.",
        "Expected income is excluded from received cash flow.",
      ],
    },
  ],
} satisfies Feature;

export default function IncomePage() {
  return <FeatureScreen feature={feature} className={styles.screen} />;
}
