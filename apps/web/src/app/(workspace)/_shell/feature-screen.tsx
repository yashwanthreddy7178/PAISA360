import type { ReactNode } from "react";
import Link from "next/link";
import {
  Metric,
  Metrics,
  Page,
  PageHeader,
  Panel,
  ProgressRow,
  ProgressRows,
  Row,
  Rows,
} from "@/components/page-layout";
import { Button } from "@/components/ui/button";

type MetricData = readonly [label: string, value: string, detail?: string];
type RowData = readonly [
  label: string,
  detail: string,
  value: string,
  href?: string,
  download?: boolean,
];
type ProgressData = readonly [label: string, value: string, percent: number];

export type FeatureSection =
  | { title: string; rows: readonly RowData[] }
  | { title: string; progress: readonly ProgressData[] }
  | { title: string; paragraphs: readonly string[] };

export type Feature = {
  title: string;
  description: string;
  action?: string;
  actionHref?: string;
  metrics?: readonly MetricData[];
  sections?: readonly FeatureSection[];
};

/** A page drawn from a `Feature`: a header, summary figures, then panels. */
export function FeatureScreen({
  feature,
  children,
}: {
  feature: Feature;
  children?: ReactNode;
}) {
  return (
    <Page>
      <PageHeader title={feature.title} description={feature.description}>
        {feature.action &&
          (feature.actionHref ? (
            <Button asChild>
              <Link href={feature.actionHref}>{feature.action}</Link>
            </Button>
          ) : (
            <Button disabled>{feature.action}</Button>
          ))}
      </PageHeader>
      {feature.metrics && (
        <Metrics aria-label={`${feature.title} summary`}>
          {feature.metrics.map(([label, value, detail]) => (
            <Metric key={label} label={label} value={value} detail={detail} />
          ))}
        </Metrics>
      )}
      {children}
      {feature.sections?.map((panel) => (
        <FeaturePanel key={panel.title} panel={panel} />
      ))}
    </Page>
  );
}

function FeaturePanel({ panel }: { panel: FeatureSection }) {
  return (
    <Panel title={panel.title}>
      {"rows" in panel && (
        <Rows>
          {panel.rows.map(([label, detail, value, href, download]) => (
            <Row
              key={`${label}-${detail}`}
              title={label}
              detail={detail}
              value={href ? undefined : value}
              action={
                href && (
                  <Button asChild variant="link" className="h-auto px-0">
                    {download ? (
                      <a href={href} download>
                        {value}
                      </a>
                    ) : (
                      <Link
                        href={href}
                        aria-label={`${value} ${label.toLowerCase()}`}
                      >
                        {value}
                      </Link>
                    )}
                  </Button>
                )
              }
            />
          ))}
        </Rows>
      )}
      {"progress" in panel && (
        <ProgressRows>
          {panel.progress.map(([label, value, percent]) => (
            <ProgressRow
              key={label}
              label={label}
              detail={value}
              percent={percent}
              barLabel={label}
            />
          ))}
        </ProgressRows>
      )}
      {"paragraphs" in panel &&
        panel.paragraphs.map((paragraph) => (
          <p key={paragraph} className="text-sm text-muted-foreground">
            {paragraph}
          </p>
        ))}
    </Panel>
  );
}
