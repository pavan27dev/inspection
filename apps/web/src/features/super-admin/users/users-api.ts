import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateUserRequest,
  ListUsersQuery,
  ManagedUser,
  Paginated,
  UpdateUserRequest,
} from '@hi/contracts';
import { http, type ApiError } from '@/lib/api-client';

/**
 * Which accounts a screen manages. "team" is an Admin's own view: the engineers who work
 * with them, where the only action is setting a new temporary password.
 */
export type UserKind = 'admins' | 'engineers' | 'team';

const PATH: Record<UserKind, string> = {
  admins: '/super-admin/admins',
  engineers: '/super-admin/engineers',
  team: '/admin/engineers',
};

const usersKey = (kind: UserKind) => ['super-admin', 'users', kind] as const;

export function useUsers(kind: UserKind, query: ListUsersQuery) {
  return useQuery<Paginated<ManagedUser>, ApiError>({
    queryKey: [...usersKey(kind), query.page, query.limit, query.q ?? '', query.status ?? ''],
    queryFn: async ({ signal }) => {
      const params: Record<string, string | number> = { page: query.page, limit: query.limit };
      if (query.q) params.q = query.q;
      if (query.status) params.status = query.status;
      const { data } = await http.get<Paginated<ManagedUser>>(PATH[kind], { params, signal });
      return data;
    },
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
}

/** After any change, the list and the dashboard's people counts are both out of date. */
function useInvalidateUsers(kind: UserKind) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: usersKey(kind) }),
      queryClient.invalidateQueries({ queryKey: ['super-admin', 'dashboard'] }),
    ]);
}

export function useCreateUser(kind: UserKind) {
  const invalidate = useInvalidateUsers(kind);
  return useMutation<ManagedUser, ApiError, CreateUserRequest>({
    mutationFn: async (input) => (await http.post<ManagedUser>(PATH[kind], input)).data,
    onSuccess: invalidate,
  });
}

export function useUpdateUser(kind: UserKind) {
  const invalidate = useInvalidateUsers(kind);
  return useMutation<ManagedUser, ApiError, { id: string; input: UpdateUserRequest }>({
    mutationFn: async ({ id, input }) => (await http.put<ManagedUser>(`${PATH[kind]}/${id}`, input)).data,
    onSuccess: invalidate,
  });
}

export function useSetUserStatus(kind: UserKind) {
  const invalidate = useInvalidateUsers(kind);
  return useMutation<ManagedUser, ApiError, { id: string; status: 'ACTIVE' | 'DEACTIVATED' }>({
    mutationFn: async ({ id, status }) =>
      (await http.patch<ManagedUser>(`${PATH[kind]}/${id}/status`, { status })).data,
    onSuccess: invalidate,
  });
}

export function useResetUserPassword(kind: UserKind) {
  const invalidate = useInvalidateUsers(kind);
  return useMutation<void, ApiError, { id: string; password: string }>({
    mutationFn: async ({ id, password }) => {
      await http.post(`${PATH[kind]}/${id}/reset-password`, { password });
    },
    onSuccess: invalidate,
  });
}
