import { useQuery } from '@tanstack/react-query';
import { request } from './api';
const names = new Intl.DisplayNames(['ru'], { type: 'region' });
export function useGeography(country: string) {
  const countries = useQuery({
    queryKey: ['countries'],
    staleTime: Infinity,
    queryFn: () => request<{ code: string; name: string }[]>('/organizations/countries'),
  });
  const regions = useQuery({
    queryKey: ['regions', country],
    staleTime: Infinity,
    queryFn: () =>
      request<{ code: string; name: string }[]>('/organizations/regions?country=' + country),
    enabled: !!country,
  });
  return {
    countries:
      countries.data
        ?.map((c) => ({ value: c.code, label: names.of(c.code) || c.name }))
        .sort((a, b) => a.label.localeCompare(b.label, 'ru')) || [],
    regions: regions.data?.map((r) => ({ value: r.code, label: r.name })) || [],
    loading: countries.isPending || regions.isPending,
    error: countries.error || regions.error,
  };
}
