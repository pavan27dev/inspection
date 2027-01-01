import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { NotificationList } from '@hi/contracts';
import { http, type ApiError } from '@/lib/api-client';

const KEY = ['notifications'] as const;

export function useNotifications(limit = 50) {
  return useQuery<NotificationList, ApiError>({
    queryKey: [...KEY, limit],
    queryFn: async ({ signal }) => (await http.get<NotificationList>('/notifications', { params: { limit }, signal })).data,
    staleTime: 20_000,
    // New assignments show up without a reload.
    refetchInterval: 60_000,
  });
}

/** Unread count for the menu badge. Shares the list request, so it costs nothing extra. */
export function useUnreadCount(): number {
  return useNotifications().data?.unreadCount ?? 0;
}

export function useMarkRead() {
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, string | 'all'>({
    mutationFn: async (target) => {
      await http.post(target === 'all' ? '/notifications/read-all' : `/notifications/${target}/read`);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}
