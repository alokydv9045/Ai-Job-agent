import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { ApplicationListSkeleton, KpiGridSkeleton, Skeleton } from '@/components/ui/skeleton';

export default function DashboardLoading() {
  return (
    <div className="min-h-screen pb-16">
      <div className="border-b border-slate-200/80 bg-white/80 dark:border-slate-800 dark:bg-slate-950/80">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="space-y-1.5">
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-3 w-64" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-9 w-24 rounded-lg" />
            <Skeleton className="h-9 w-24 rounded-lg" />
          </div>
        </div>
      </div>
      <main className="mx-auto max-w-6xl space-y-6 px-4 pt-6 sm:px-6">
        <KpiGridSkeleton />
        <Card>
          <CardContent className="flex flex-wrap gap-2.5 p-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-9 w-36 rounded-lg" />
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-9 w-64 rounded-lg" />
          </CardHeader>
          <ApplicationListSkeleton count={3} />
        </Card>
      </main>
    </div>
  );
}
