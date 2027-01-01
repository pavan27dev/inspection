import { useMutation, useQuery } from '@tanstack/react-query';
import type {
  B2cDashboard,
  BookingDetail,
  CreateBookingRequest,
  InspectionDetail,
  UpdateBookingRequest,
} from '@hi/contracts';
import { http, type ApiError } from '@/lib/api-client';
import { useInvalidateInspections } from '../inspections/inspections-api';

export function useB2cDashboard() {
  return useQuery<B2cDashboard, ApiError>({
    queryKey: ['b2c', 'dashboard'],
    queryFn: async ({ signal }) => (await http.get<B2cDashboard>('/b2c/dashboard', { signal })).data,
    staleTime: 15_000,
  });
}

export function useBooking(id: string | null) {
  return useQuery<BookingDetail, ApiError>({
    queryKey: ['b2c', 'booking', id],
    queryFn: async ({ signal }) => (await http.get<BookingDetail>(`/b2c/bookings/${id}`, { signal })).data,
    enabled: id !== null,
    // The form must start from what is stored now, not from an earlier visit.
    staleTime: 0,
    gcTime: 0,
  });
}

export function useCreateBooking() {
  const invalidate = useInvalidateInspections();
  return useMutation<InspectionDetail, ApiError, CreateBookingRequest>({
    mutationFn: async (input) => (await http.post<InspectionDetail>('/b2c/bookings', input)).data,
    onSuccess: invalidate,
  });
}

export function useUpdateBooking() {
  const invalidate = useInvalidateInspections();
  return useMutation<BookingDetail, ApiError, { id: string; input: UpdateBookingRequest }>({
    mutationFn: async ({ id, input }) => (await http.put<BookingDetail>(`/b2c/bookings/${id}`, input)).data,
    onSuccess: invalidate,
  });
}

/** Uploads or replaces the floor plan: an image or a PDF, sent as the request body. */
export function useSetFloorPlan(bookingId: string) {
  const invalidate = useInvalidateInspections();
  return useMutation<BookingDetail, ApiError, File>({
    mutationFn: async (file) =>
      (await http.put<BookingDetail>(`/b2c/bookings/${bookingId}/floor-plan`, file, { headers: { 'Content-Type': file.type }, timeout: 60_000 })).data,
    onSuccess: invalidate,
  });
}

export function useRemoveFloorPlan(bookingId: string) {
  const invalidate = useInvalidateInspections();
  return useMutation<BookingDetail, ApiError, void>({
    mutationFn: async () => (await http.delete<BookingDetail>(`/b2c/bookings/${bookingId}/floor-plan`)).data,
    onSuccess: invalidate,
  });
}
