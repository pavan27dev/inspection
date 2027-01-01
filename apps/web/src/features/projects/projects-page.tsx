import {
  listProjectsQuerySchema,
  PROJECT_STATUS_LABELS,
  PROJECT_STATUSES,
  PROJECT_TYPE_LABELS,
  type ListProjectsQuery,
  type ProjectListItem,
} from '@hi/contracts';
import { Building2, Plus, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { Select } from '@/components/ui/fields';
import { Pagination } from '@/components/ui/pagination';
import { SearchInput } from '@/components/ui/search-input';
import { formatDate, formatNumber } from '@/lib/format';
import { APP_NAME, cn } from '@/lib/utils';
import { useCurrentUser } from '../auth/auth-context';
import { useAreaPath, useTimezone } from '../shell/area';
import { ProgressMeter, ProjectStatusBadge } from './project-bits';
import { useProjects } from './projects-api';

const PAGE_SIZE = 20;

/** Search, status and page live in the address bar, so a reload or a shared link shows the same list. */
function useListQuery(): [ListProjectsQuery, (patch: Partial<ListProjectsQuery>) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const query = useMemo<ListProjectsQuery>(() => {
    const parsed = listProjectsQuerySchema.safeParse({
      page: searchParams.get('page') ?? undefined,
      limit: PAGE_SIZE,
      q: searchParams.get('q') ?? undefined,
      status: searchParams.get('status') ?? undefined,
    });
    return parsed.success ? parsed.data : { page: 1, limit: PAGE_SIZE };
  }, [searchParams]);

  const update = useCallback(
    (patch: Partial<ListProjectsQuery>) => {
      const next = { ...query, ...patch };
      const params = new URLSearchParams();
      if (next.q) params.set('q', next.q);
      if (next.status) params.set('status', next.status);
      if (next.page > 1) params.set('page', String(next.page));
      setSearchParams(params, { replace: true });
    },
    [query, setSearchParams],
  );
  return [query, update];
}

function ProjectName({ project, to }: { project: ProjectListItem; to: string }) {
  return (
    <div className="min-w-0">
      <Link to={to} className="rounded text-sm font-medium text-ink hover:text-brand-strong hover:underline">
        {project.name}
      </Link>
      <p className="truncate text-xs text-muted">
        <span className="tabular">{project.code}</span>, {project.city}
      </p>
    </div>
  );
}

export function ProjectsPage() {
  const user = useCurrentUser();
  const area = useAreaPath();
  const timezone = useTimezone();
  const canOnboard = user.role === 'SUPER_ADMIN';
  const [query, updateQuery] = useListQuery();
  const { data, error, isPending, isFetching, isPlaceholderData, refetch } = useProjects(query);

  useEffect(() => {
    document.title = `B2B projects | ${APP_NAME}`;
  }, []);

  useEffect(() => {
    if (data && !isPlaceholderData && query.page > data.meta.totalPages) updateQuery({ page: data.meta.totalPages });
  }, [data, isPlaceholderData, query.page, updateQuery]);

  const onSearch = useCallback((q: string) => updateQuery({ q: q || undefined, page: 1 }), [updateQuery]);
  const filtered = Boolean(query.q || query.status);
  const rows = data?.data ?? [];
  const linkTo = (project: ProjectListItem) => `${area}/b2b-projects/${project.id}`;

  const onboardButton = canOnboard && (
    <Link
      to={`${area}/b2b-projects/new`}
      className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-brand px-4 text-sm font-medium text-white hover:bg-brand-strong"
    >
      <Plus className="size-4" aria-hidden="true" />
      Onboard project
    </Link>
  );

  return (
    <div>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-ink">B2B projects</h1>
          <p className="mt-1 text-sm text-muted">
            {canOnboard
              ? 'Builder projects, their towers and units, and how far each inspection has got.'
              : 'The projects assigned to you, and how far each inspection has got.'}
          </p>
        </div>
        {onboardButton}
      </div>

      <Card className="mt-6">
        <div className="flex flex-col gap-3 border-b border-line p-4 sm:flex-row sm:items-center sm:justify-between">
          <SearchInput
            value={query.q ?? ''}
            onSearch={onSearch}
            placeholder="Search name, code or city"
            label="Search projects"
            className="sm:max-w-xs"
          />
          <Select
            className="sm:w-44"
            aria-label="Project status"
            value={query.status ?? ''}
            onChange={(event) =>
              updateQuery({ status: (event.target.value || undefined) as ListProjectsQuery['status'], page: 1 })
            }
          >
            <option value="">All statuses</option>
            {PROJECT_STATUSES.map((status) => (
              <option key={status} value={status}>
                {PROJECT_STATUS_LABELS[status]}
              </option>
            ))}
          </Select>
        </div>

        {isPending ? (
          <div className="divide-y divide-line" role="status" aria-label="Loading projects">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="flex items-center gap-4 px-5 py-4">
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-56 max-w-full" />
                  <Skeleton className="h-3 w-40 max-w-full" />
                </div>
                <Skeleton className="hidden h-4 w-32 sm:block" />
              </div>
            ))}
          </div>
        ) : !data ? (
          <div className="p-5">
            <ErrorNotice
              title="The projects could not be loaded"
              message={error?.message ?? 'Try again in a moment.'}
              action={
                <Button variant="secondary" size="sm" onClick={() => void refetch()} loading={isFetching}>
                  Try again
                </Button>
              }
            />
          </div>
        ) : rows.length === 0 ? (
          filtered ? (
            <EmptyState icon={Search} title="No projects match" description="Check the spelling, or clear the search and status." />
          ) : (
            <div className="flex flex-col items-center pb-8">
              <EmptyState
                icon={Building2}
                title="No projects yet"
                description={
                  canOnboard
                    ? 'Onboard the first project: its details, team, towers and units.'
                    : 'Projects appear here once a Super Admin assigns them to you.'
                }
              />
              {onboardButton}
            </div>
          )
        ) : (
          <div className={cn('transition-opacity', isPlaceholderData && 'opacity-60')} aria-busy={isPlaceholderData}>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full text-sm">
                <thead className="border-b border-line bg-sunken text-left text-xs text-muted">
                  <tr>
                    <th scope="col" className="px-5 py-2.5 font-medium">Project</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Type</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">Towers</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">Units</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Inspections completed</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                    <th scope="col" className="py-2.5 pr-5 pl-3 font-medium">Onboarded</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((project) => (
                    <tr key={project.id}>
                      <td className="max-w-72 px-5 py-3">
                        <ProjectName project={project} to={linkTo(project)} />
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-ink-soft">{PROJECT_TYPE_LABELS[project.type]}</td>
                      <td className="tabular px-3 py-3 text-right text-ink-soft">{formatNumber(project.towers)}</td>
                      <td className="tabular px-3 py-3 text-right text-ink-soft">{formatNumber(project.units)}</td>
                      <td className="px-3 py-3">
                        <ProgressMeter done={project.completedInspections} total={project.inspections} />
                      </td>
                      <td className="px-3 py-3">
                        <ProjectStatusBadge status={project.status} />
                      </td>
                      <td className="tabular py-3 pr-5 pl-3 whitespace-nowrap text-ink-soft">
                        {formatDate(project.createdAt, timezone)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className="divide-y divide-line lg:hidden">
              {rows.map((project) => (
                <li key={project.id} className="px-4 py-4">
                  <div className="flex items-start justify-between gap-3">
                    <ProjectName project={project} to={linkTo(project)} />
                    <ProjectStatusBadge status={project.status} />
                  </div>
                  <p className="tabular mt-2 text-xs text-muted">
                    {PROJECT_TYPE_LABELS[project.type]}, {formatNumber(project.towers)}{' '}
                    {project.towers === 1 ? 'tower' : 'towers'}, {formatNumber(project.units)}{' '}
                    {project.units === 1 ? 'unit' : 'units'}
                  </p>
                  <ProgressMeter className="mt-2" done={project.completedInspections} total={project.inspections} />
                </li>
              ))}
            </ul>

            <Pagination meta={data.meta} count={rows.length} onPage={(page) => updateQuery({ page })} />
          </div>
        )}
      </Card>
    </div>
  );
}
