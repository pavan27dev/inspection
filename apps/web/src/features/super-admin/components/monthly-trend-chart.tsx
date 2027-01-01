import type { MonthlyTrendPoint } from '@hi/contracts';
import { ChartLine, Table2, TrendingUp } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { SOURCE_STYLE } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { formatMonth, formatNumber } from '@/lib/format';

interface TrendDatum extends MonthlyTrendPoint {
  label: string;
  fullLabel: string;
}

const AXIS_TEXT = { fontSize: 12, fill: 'var(--color-muted)' } as const;

function TrendTooltip({ active, payload }: { active?: boolean; payload?: ReadonlyArray<{ payload?: TrendDatum }> }) {
  const datum = payload?.[0]?.payload;
  if (!active || !datum) return null;
  return (
    <div className="rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm shadow-md">
      <p className="font-medium text-ink">{datum.fullLabel}</p>
      <dl className="tabular mt-1.5 space-y-1">
        {(['B2B', 'B2C'] as const).map((source) => (
          <div key={source} className="flex items-center justify-between gap-6">
            <dt className="flex items-center gap-1.5 text-muted">
              <span className="size-2 rounded-sm" style={{ backgroundColor: SOURCE_STYLE[source].fill }} aria-hidden="true" />
              {source}
            </dt>
            <dd className="font-medium text-ink">{formatNumber(source === 'B2B' ? datum.b2b : datum.b2c)}</dd>
          </div>
        ))}
        <div className="flex items-center justify-between gap-6 border-t border-line pt-1">
          <dt className="text-muted">Completed</dt>
          <dd className="font-medium text-ink">{formatNumber(datum.completed)}</dd>
        </div>
      </dl>
    </div>
  );
}

/** Inspections per month for the last twelve months, one line each for B2B and B2C. */
export function MonthlyTrendChart({ points }: { points: MonthlyTrendPoint[] }) {
  const [view, setView] = useState<'chart' | 'table'>('chart');

  const data = useMemo<TrendDatum[]>(
    () =>
      points.map((point, index) => ({
        ...point,
        // Name the year on the first month and on each January, so the axis is never ambiguous.
        label: formatMonth(point.month, index === 0 || point.month.endsWith('-01')),
        fullLabel: formatMonth(point.month, true),
      })),
    [points],
  );
  const totals = useMemo(
    () => points.reduce((sum, point) => ({ b2b: sum.b2b + point.b2b, b2c: sum.b2c + point.b2c }), { b2b: 0, b2c: 0 }),
    [points],
  );
  const hasData = totals.b2b + totals.b2c > 0;

  return (
    <Card aria-labelledby="trend-heading" className="flex flex-col">
      <CardHeader
        headingId="trend-heading"
        title="Monthly inspections"
        description="Last 12 months by inspection date. Not affected by the period filter."
        action={
          hasData && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setView((current) => (current === 'chart' ? 'table' : 'chart'))}
              aria-pressed={view === 'table'}
            >
              {view === 'chart' ? (
                <Table2 className="size-4" aria-hidden="true" />
              ) : (
                <ChartLine className="size-4" aria-hidden="true" />
              )}
              {view === 'chart' ? 'Show table' : 'Show chart'}
            </Button>
          )
        }
      />
      <CardBody className="flex flex-1 flex-col">
        {!hasData ? (
          <EmptyState
            icon={TrendingUp}
            title="No inspections in the last 12 months"
            description="The monthly trend appears here once inspections are scheduled."
            className="my-auto"
          />
        ) : (
          <>
            <ul className="flex flex-wrap gap-x-6 gap-y-1 text-sm" aria-label="Series">
              {(['B2B', 'B2C'] as const).map((source) => (
                <li key={source} className="flex items-center gap-2">
                  <span
                    className="h-0.5 w-4 rounded-full"
                    style={{ backgroundColor: SOURCE_STYLE[source].fill }}
                    aria-hidden="true"
                  />
                  <span className="text-ink-soft">{source}</span>
                  <span className="tabular font-medium text-ink">
                    {formatNumber(source === 'B2B' ? totals.b2b : totals.b2c)}
                  </span>
                </li>
              ))}
            </ul>

            {view === 'chart' ? (
              <div className="mt-3 h-64 w-full" role="img" aria-label="Line chart of monthly B2B and B2C inspections. Use Show table for the figures.">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                    <CartesianGrid vertical={false} stroke="var(--color-line)" />
                    <XAxis
                      dataKey="label"
                      tickLine={false}
                      axisLine={{ stroke: 'var(--color-line-strong)' }}
                      tick={AXIS_TEXT}
                      tickMargin={8}
                      interval="preserveStartEnd"
                      minTickGap={16}
                    />
                    <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={AXIS_TEXT} width={36} />
                    <Tooltip
                      content={<TrendTooltip />}
                      cursor={{ stroke: 'var(--color-line-strong)', strokeWidth: 1 }}
                      isAnimationActive={false}
                    />
                    {(['B2B', 'B2C'] as const).map((source) => (
                      <Line
                        key={source}
                        name={source}
                        dataKey={source === 'B2B' ? 'b2b' : 'b2c'}
                        type="linear"
                        stroke={SOURCE_STYLE[source].fill}
                        strokeWidth={2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        dot={false}
                        activeDot={{ r: 5, stroke: 'var(--color-surface)', strokeWidth: 2 }}
                        isAnimationActive={false}
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="mt-3 max-h-64 overflow-auto rounded-lg border border-line">
                <table className="tabular w-full text-sm">
                  <thead className="sticky top-0 bg-sunken text-left text-muted">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-medium">Month</th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">B2B</th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">B2C</th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">Completed</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.map((row) => (
                      <tr key={row.month}>
                        <th scope="row" className="px-3 py-2 text-left font-normal text-ink">{row.fullLabel}</th>
                        <td className="px-3 py-2 text-right text-ink">{formatNumber(row.b2b)}</td>
                        <td className="px-3 py-2 text-right text-ink">{formatNumber(row.b2c)}</td>
                        <td className="px-3 py-2 text-right text-ink">{formatNumber(row.completed)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </CardBody>
    </Card>
  );
}
