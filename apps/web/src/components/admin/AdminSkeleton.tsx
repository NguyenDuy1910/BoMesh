"use client";

import { Skeleton } from "@heroui/react";

import { useMessages } from "@/lib/i18n";

const Line = ({ width, height = 12 }: { width: number; height?: number }) => <Skeleton className="skeleton--line" style={{ width: `${width}%`, height }} />;

const LINES = [52, 88, 74, 92, 66, 80];

function PanelSkeleton() {
  return (
    <section className="adm-panel">
      <div className="adm-panel__body">
        {LINES.map((width) => (
          <Line key={width} width={width} />
        ))}
      </div>
    </section>
  );
}

/** An admin page's figures and the row of panels under them while they load, built from their own boxes (preview
 *  `X.adm.skeleton`). `stats={false}`: the row alone; `row`: its classes when it isn't the main one. */
export function AdminSkeleton({ stats = true, row = "adm-row--main" }: { stats?: boolean; row?: string }) {
  const m = useMessages();
  return (
    <div className="adm-skel" aria-busy="true" aria-label={m.common.loading}>
      {stats ? (
        <div className="adm-stats">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="adm-stat">
              <span className="adm-stat__label">
                <Line width={48} />
              </span>
              <span className="adm-stat__value">
                <Line width={34} height={22} />
              </span>
              <span className="adm-stat__note">
                <Line width={60} height={10} />
              </span>
            </div>
          ))}
        </div>
      ) : null}
      <div className={`adm-row ${row}`}>
        <PanelSkeleton />
        <PanelSkeleton />
      </div>
    </div>
  );
}
