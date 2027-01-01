/** Each recorded action in plain words, for the activity log screen. */
const LABELS: Record<string, string> = {
  'auth.login': 'Signed in',
  'auth.logout': 'Signed out',
  'auth.login_failed': 'Sign-in failed: wrong email, number or password',
  'auth.login_blocked_inactive': 'Sign-in refused: the account is deactivated',
  'auth.password_changed': 'Changed their own password',
  'auth.password_change_failed': 'Tried to change their password with a wrong current password',
  'auth.refresh_reuse_detected': 'A stolen or replayed session was detected and every session of the account was ended',
  'user.created': 'Created an account',
  'user.updated': 'Changed an account',
  'user.password_reset': 'Set a new temporary password for an account',
  'project.created': 'Onboarded a project',
  'project.updated': 'Changed project details',
  'project.deleted': 'Deleted a project',
  'project.admins_changed': "Changed a project's Admins",
  'project.engineers_changed': "Changed a project's engineers",
  'project.tower_added': 'Added a tower',
  'project.tower_renamed': 'Renamed a tower',
  'project.tower_deleted': 'Deleted a tower',
  'project.floor_added': 'Added a floor',
  'project.floor_deleted': 'Deleted a floor',
  'project.unit_added': 'Added a unit',
  'project.unit_updated': 'Changed a unit',
  'project.unit_deleted': 'Deleted a unit',
  'project.logo_changed': "Changed a project's logo",
  'project.logo_removed': "Removed a project's logo",
  'booking.created': 'Created a B2C booking',
  'booking.updated': 'Changed a B2C booking',
  'booking.floor_plan_changed': "Changed a booking's floor plan",
  'booking.floor_plan_removed': "Removed a booking's floor plan",
  'inspection.assigned': 'Assigned an engineer',
  'inspection.started': 'Started an inspection',
  'inspection.space_removed': 'Removed a space from an inspection',
  'inspection.submitted': 'Submitted an inspection for review',
  'inspection.returned': 'Sent an inspection back to the engineer',
  'inspection.approved': 'Approved an inspection',
  'inspection.cancelled': 'Cancelled an inspection',
  'inspection.restored': 'Restored a cancelled inspection',
  'inspection.reinspection_requested': 'Requested a re-inspection',
  'report.requested': 'Asked for a report',
  'report.emailed': 'Emailed a report',
  'report.bulk_downloaded': 'Downloaded several reports as a ZIP file',
  'checklist.uploaded': 'Uploaded a scoring workbook',
  'checklist.published': 'Started using a new checklist version',
  'checklist.discarded': 'Discarded a checklist draft',
  'settings.updated': 'Changed the settings',
};

export function activitySummary(action: string): string {
  return LABELS[action] ?? action.replace(/[._]/g, ' ');
}

/** Details nobody should read back from a log, whatever a caller once stored there. */
const NEVER_SHOWN = /password|secret|token|hash/i;

const labelOf = (key: string) =>
  key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, (first) => first.toUpperCase())
    .toLowerCase()
    .replace(/^./, (first) => first.toUpperCase());

function valueOf(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map((item) => (typeof item === 'object' ? JSON.stringify(item) : String(item))).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** What was stored with an action, as short label and value pairs for a person to read. */
export function activityDetails(metadata: unknown): Array<{ label: string; value: string }> {
  if (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata)) return [];
  return Object.entries(metadata as Record<string, unknown>)
    // Internal record numbers mean nothing to a reader; the action and the person say what happened.
    .filter(([key]) => !NEVER_SHOWN.test(key) && !/(^id|Id|Ids|_ids?)$/.test(key))
    .map(([key, value]) => ({ label: labelOf(key), value: valueOf(value).slice(0, 300) }))
    .filter((detail) => detail.value !== '');
}
