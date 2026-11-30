import { notFound } from "next/navigation";
import { sectionIds, sections, type Section } from "../sections";
import { WorkspacePage } from "../workspace-page";

export const dynamicParams = false;

export function generateStaticParams() {
  return sectionIds
    .filter(
      (section) =>
        section !== "overview" &&
        section !== "accounts" &&
        section !== "transactions",
    )
    .map((section) => ({ section }));
}

type SectionPageProps = { params: Promise<{ section: string }> };

async function getSection(params: SectionPageProps["params"]) {
  const { section } = await params;
  if (!Object.hasOwn(sections, section)) notFound();
  return section as Section;
}

export async function generateMetadata({ params }: SectionPageProps) {
  return { title: `${sections[await getSection(params)]} | Paisa360` };
}

export default async function SectionPage({ params }: SectionPageProps) {
  return <WorkspacePage section={await getSection(params)} />;
}
