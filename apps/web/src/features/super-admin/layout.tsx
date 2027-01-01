import { AppLayout } from '../shell/app-layout';
import { SUPER_ADMIN_NAV } from './nav-items';

export function SuperAdminLayout() {
  return <AppLayout basePath="/super-admin" roleLabel="Super Admin" nav={SUPER_ADMIN_NAV} />;
}
