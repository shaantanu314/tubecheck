"use client";

import { Component, type ComponentProps, type ReactNode } from "react";
import { ReportView } from "@/components/report-view";
import type { ActionItem } from "@/lib/actionItems";
import { candidatesFrom, defaultSelection } from "@/lib/deepAudit";
import type { RiskResult } from "@/lib/risk";
import { readSavedResult, type SavedScan } from "@/lib/scanTypes";

/** A saved scan shown with the same report view as a fresh check. A scan that no longer fits shows a notice, not a crash. */

const NOTICE = "This scan was saved by an older version and can't be shown. Run a new check to replace it.";

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <p role="alert" className="rounded-xl bg-surface-muted px-4 py-3 text-sm">{NOTICE}</p> : this.props.children;
  }
}

export function SavedReport({
  scan,
  actionItems,
  focus,
}: {
  scan: SavedScan;
  actionItems?: readonly ActionItem[];
  focus?: ComponentProps<typeof ReportView>["focus"];
}) {
  const result = readSavedResult(scan);
  if (!result) return <p role="alert" className="rounded-xl bg-surface-muted px-4 py-3 text-sm">{NOTICE}</p>;
  return (
    <Boundary>
      <Saved scan={scan} result={result} actionItems={actionItems} focus={focus} />
    </Boundary>
  );
}

function Saved({
  scan,
  result,
  actionItems,
  focus,
}: {
  scan: SavedScan;
  result: RiskResult;
  actionItems?: readonly ActionItem[];
  focus?: ComponentProps<typeof ReportView>["focus"];
}) {
  // Scans saved before the deep audit existed have no selection: show the suggested one.
  const selected = scan.deepAudit ?? defaultSelection(candidatesFrom(scan.uploads, result));
  return <ReportView channelTitle={scan.channelTitle} uploads={scan.uploads} result={result} actionItems={actionItems} focus={focus} channelId={scan.channelId} deepAudit={{ channelId: scan.channelId, selected }} />;
}
