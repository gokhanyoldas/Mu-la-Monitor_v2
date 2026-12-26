revoke execute on function public.cleanup_retention(integer)
  from public, anon, authenticated;
grant execute on function public.cleanup_retention(integer)
  to service_role;