import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/feedback';

function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <Card className="p-5">
      <Skeleton className="h-5 w-40" />
      <Skeleton className="mt-2 h-4 w-64 max-w-full" />
      <div className="mt-5 space-y-4">
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="flex items-center justify-between gap-4">
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-1/2" />
            </div>
            <Skeleton className="h-5 w-20 rounded-full" />
          </div>
        ))}
      </div>
    </Card>
  );
}

/** The dashboard's shape in grey blocks, shown on the first load so the page does not jump. */
export function DashboardSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 [&>div]:min-w-0" role="status" aria-label="Loading dashboard">
      <Card className="p-6 lg:col-span-8">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="mt-2 h-12 w-28" />
        <Skeleton className="mt-5 h-7 w-full" />
        <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5">
          {Array.from({ length: 5 }, (_, index) => (
            <Skeleton key={index} className="h-11" />
          ))}
        </div>
        <Skeleton className="mt-6 h-12 w-full" />
      </Card>
      <div className="grid grid-cols-2 gap-4 lg:col-span-4">
        {Array.from({ length: 4 }, (_, index) => (
          <Card key={index} className="p-5">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="mt-2 h-8 w-12" />
            <Skeleton className="mt-3 h-3 w-24" />
          </Card>
        ))}
      </div>
      <Card className="p-5 lg:col-span-8">
        <Skeleton className="h-5 w-44" />
        <Skeleton className="mt-5 h-64 w-full" />
      </Card>
      <Card className="p-5 lg:col-span-4">
        <Skeleton className="h-5 w-44" />
        <Skeleton className="mt-5 h-7 w-full" />
        <Skeleton className="mt-4 h-10 w-full" />
        <Skeleton className="mt-8 h-7 w-full" />
        <Skeleton className="mt-4 h-10 w-full" />
      </Card>
      <div className="lg:col-span-6">
        <ListSkeleton />
      </div>
      <div className="lg:col-span-6">
        <ListSkeleton />
      </div>
    </div>
  );
}
