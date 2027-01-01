import {
  BarChart3,
  Bell,
  Building2,
  ClipboardList,
  FileText,
  HardHat,
  History,
  Home,
  House,
  RotateCcw,
  Settings,
  ShieldCheck,
  UserPlus,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  /** Path segment under the area's base path. Empty for the home screen. */
  path: string;
  label: string;
  icon: LucideIcon;
  /** Present while the screen is not built: what it will do and which module delivers it. */
  pending?: { summary: string; module: string };
  /** Shows the number of unread notifications beside the label. */
  badge?: 'unread';
}

export const SUPER_ADMIN_NAV: NavItem[] = [
  { path: '', label: 'Home', icon: Home },
  { path: 'b2b-projects', label: 'B2B projects', icon: Building2 },
  { path: 'b2c-projects', label: 'B2C projects', icon: House },
  { path: 'admin-users', label: 'Admin users', icon: ShieldCheck },
  { path: 'engineers', label: 'Employee users', icon: HardHat },
  { path: 'inspections', label: 'All inspections', icon: ClipboardList },
  { path: 'reports', label: 'Reports', icon: FileText },
  { path: 'analytics', label: 'Analytics', icon: BarChart3 },
  { path: 'notifications', label: 'Notifications', icon: Bell, badge: 'unread' },
  { path: 'activity', label: 'Activity log', icon: History },
  { path: 'settings', label: 'Settings', icon: Settings },
];

/** An Admin works on the projects and bookings assigned to them, and with the engineers on those. */
export const ADMIN_NAV: NavItem[] = [
  { path: '', label: 'Dashboard', icon: Home },
  { path: 'b2b-projects', label: 'My projects', icon: Building2 },
  { path: 'b2c-projects', label: 'B2C bookings', icon: House },
  { path: 'inspections', label: 'Inspections', icon: ClipboardList },
  { path: 'assign', label: 'Assign engineers', icon: UserPlus },
  { path: 'reinspections', label: 'Re-inspections', icon: RotateCcw },
  { path: 'reports', label: 'Reports', icon: FileText },
  { path: 'analytics', label: 'Analytics', icon: BarChart3 },
  { path: 'employees', label: 'Employees', icon: HardHat },
  { path: 'notifications', label: 'Notifications', icon: Bell, badge: 'unread' },
];

/** An Engineer sees the inspections assigned to them and nothing else. */
export const ENGINEER_NAV: NavItem[] = [
  { path: 'inspections', label: 'My inspections', icon: ClipboardList },
  { path: 'notifications', label: 'Notifications', icon: Bell, badge: 'unread' },
];
