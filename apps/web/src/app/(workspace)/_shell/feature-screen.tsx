import type { ReactNode } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import "./feature-views.css";

type Metric = readonly [label: string, value: string, detail?: string];
type Row = readonly [
  label: string,
  detail: string,
  value: string,
  href?: string,
  download?: boolean,
];
type Progress = readonly [label: string, value: string, percent: number];

export type FeatureSection =
  | { title: string; rows: readonly Row[] }
  | { title: string; progress: readonly Progress[] }
  | { title: string; paragraphs: readonly string[] };

export type Feature = {
  title: string;
  description: string;
  action?: string;
  actionHref?: string;
  metrics?: readonly Metric[];
  sections?: readonly FeatureSection[];
};

export function FeatureScreen({
  feature,
  className,
  children,
}: {
  feature: Feature;
  className: string;
  children?: ReactNode;
}) {
  return (
    <div className={`feature-screen ${className}`}>
      <FeatureHeader title={feature.title} description={feature.description}>
        {feature.action &&
          (feature.actionHref ? (
            <Button asChild>
              <Link href={feature.actionHref}>{feature.action}</Link>
            </Button>
          ) : (
            <Button disabled>{feature.action}</Button>
          ))}
      </FeatureHeader>
      {feature.metrics && (
        <dl className="feature-metrics" aria-label={`${feature.title} summary`}>
          {feature.metrics.map(([label, value, detail]) => (
            <div className="feature-card" key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
              {detail && <dd>{detail}</dd>}
            </div>
          ))}
        </dl>
      )}
      {children}
      {feature.sections?.map((panel) => (
        <FeaturePanel key={panel.title} panel={panel} />
      ))}
    </div>
  );
}

export function FeatureHeader({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <header className="feature-header">
      <div className="workspace-page-header">
        <h1 className="font-semibold">{title}</h1>
        <p>{description}</p>
      </div>
      {children}
    </header>
  );
}

function FeaturePanel({ panel }: { panel: FeatureSection }) {
  return (
    <section className="feature-card feature-panel">
      <h2>{panel.title}</h2>
      {"rows" in panel && (
        <ul className="feature-rows">
          {panel.rows.map(([label, detail, value, href, download]) => (
            <li key={`${label}-${detail}`}>
              <div>
                <h3>{label}</h3>
                <p>{detail}</p>
              </div>
              {href && download ? (
                <Button asChild variant="link" className="h-auto px-0">
                  <a href={href} download>
                    {value}
                  </a>
                </Button>
              ) : href ? (
                <Button asChild variant="link" className="h-auto px-0">
                  <Link
                    href={href}
                    aria-label={`${value} ${label.toLowerCase()}`}
                  >
                    {value}
                  </Link>
                </Button>
              ) : (
                <strong>{value}</strong>
              )}
            </li>
          ))}
        </ul>
      )}
      {"progress" in panel && (
        <ul className="feature-progress">
          {panel.progress.map(([label, value, percent]) => (
            <li key={label}>
              <div>
                <span>{label}</span>
                <span className="feature-detail">{value}</span>
              </div>
              <progress max={100} value={percent} aria-label={label} />
            </li>
          ))}
        </ul>
      )}
      {"paragraphs" in panel &&
        panel.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
    </section>
  );
}
