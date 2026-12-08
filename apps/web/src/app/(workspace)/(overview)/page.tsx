import { Dashboard } from "./overview/dashboard";

export default function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <Dashboard searchParams={searchParams} />;
}
