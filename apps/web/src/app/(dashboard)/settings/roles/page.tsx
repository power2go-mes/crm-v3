import { getRolesAndPermissionsData } from '@/lib/permissions/actions';
import { RoleMatrixClient } from './role-matrix-client';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Roles & Permissions — FINLONEXA CRM v3',
  description: 'Dynamic Role Manager for Canonical & Custom Company Roles',
};

import { PageContainer } from '@/components/shell/page-container';
import { PermissionGate } from '@/components/auth/permission-gate';

export default async function RolesPage() {
  let data;
  try {
    data = await getRolesAndPermissionsData();
  } catch {
    return <PageContainer><div role="alert" className="rounded-2xl border border-rose-200 bg-white p-6 text-sm text-rose-700">Roles and permissions could not be loaded. Refresh when the connection is available.</div></PageContainer>;
  }

  return (
    <PageContainer>
      <PermissionGate action="roles.view" showAccessDenied>
        <RoleMatrixClient
          initialRoles={data.roles}
          initialPermissions={data.permissions}
          initialRolePermissions={data.rolePermissions}
        />
      </PermissionGate>
    </PageContainer>
  );
}
