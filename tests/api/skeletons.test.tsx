// Server-render the same fallbacks used on navigation and during hydration.
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DeviceSkeleton, DocsSkeleton, HomeSkeleton, ProfileSkeleton, PublicProfileSkeleton,
  ReportDetailSkeleton, ReportsSkeleton, StatsSkeleton,
} from "../../src/components/RouteSkeletons";
import { SessionsSkeleton } from "../../src/components/Shimmer";

const pages = [
  <HomeSkeleton tab="overview" />,
  <HomeSkeleton tab="repos" />,
  <HomeSkeleton tab="compatibility" />,
  <HomeSkeleton tab="updates" />,
  <DeviceSkeleton />,
  <ProfileSkeleton />,
  <PublicProfileSkeleton />,
  <StatsSkeleton />,
  <ReportsSkeleton />,
  <ReportsSkeleton tab="reports" />,
  <ReportsSkeleton tab="performance" />,
  <ReportsSkeleton tab="sessions" />,
  <ReportDetailSkeleton />,
  <SessionsSkeleton />,
  <DocsSkeleton />,
  <DocsSkeleton reference />,
];

test("each loading region announces once and hides the individual bars", () => {
  for (const page of pages) {
    const html = renderToStaticMarkup(page);
    let bars = 0, hidden = 0;
    const labels: string[] = [];
    new HTMLRewriter()
      .on('[role="status"]', { element(el) { labels.push(el.getAttribute("aria-label") ?? ""); } })
      .on(".react-loading-skeleton", { element() { bars++; } })
      .on('[aria-hidden="true"] .react-loading-skeleton', { element() { hidden++; } })
      .transform(html);
    expect(labels).toHaveLength(1);
    expect(labels[0]).toMatch(/^Loading .+/);
    expect(bars).toBeGreaterThan(0);
    expect(hidden).toBe(bars);
    // No focusable stand-ins or line breaks below the bars.
    expect(html).not.toMatch(/<(?:a|button|input|select|br)\b/);
  }
});

test("dashboard tabs have distinct layouts and searches omit the summary", () => {
  const home = ["overview", "repos", "compatibility", "updates"].map((tab) => renderToStaticMarkup(<HomeSkeleton tab={tab} />));
  const reports = ["overview", "reports", "performance", "sessions"].map((tab) => renderToStaticMarkup(<ReportsSkeleton tab={tab} />));
  const count = (html: string) => html.match(/react-loading-skeleton/g)?.length ?? 0;
  const layout = (html: string) => html.replaceAll(/Loading \w+/g, "Loading");
  expect(new Set(home.map(layout)).size).toBe(home.length);
  expect(new Set(reports).size).toBe(reports.length);
  for (const tab of ["overview", "repos"]) {
    expect(count(renderToStaticMarkup(<HomeSkeleton tab={tab} searching />))).toBeLessThan(count(renderToStaticMarkup(<HomeSkeleton tab={tab} />)));
  }
});
