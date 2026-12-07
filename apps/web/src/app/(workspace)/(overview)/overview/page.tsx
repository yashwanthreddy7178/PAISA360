import { Dashboard } from "./dashboard";

export const metadata = { title: "Overview | Paisa360" };

export default function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <Dashboard searchParams={searchParams} />;
}
