import { B2C_PROPERTY_TYPE_LABELS, type InspectionListItem } from '@hi/contracts';
import { Link } from 'react-router-dom';
import { SourceTag } from '@/components/status';
import { formatNumber } from '@/lib/format';

/** What an inspection is of: project and unit for B2B, customer and place for B2C. */
export function inspectionSubject(item: InspectionListItem): { title: string; subtitle: string } {
  if (item.b2b) {
    return {
      title: item.b2b.projectName,
      subtitle: `${item.b2b.towerName}, floor ${item.b2b.floorNumber}, unit ${item.b2b.unitNumber}`,
    };
  }
  if (item.b2c) {
    const size = item.b2c.sizeSqft ? `, ${formatNumber(item.b2c.sizeSqft)} sq ft` : '';
    return {
      title: item.b2c.customerName,
      subtitle: `${B2C_PROPERTY_TYPE_LABELS[item.b2c.propertyType]}${size}, ${item.b2c.locality ?? item.b2c.city}`,
    };
  }
  return { title: item.code, subtitle: '' };
}

/** Code (linked to the inspection), source tag, and what is being inspected. */
export function InspectionIdentity({ item, to, showSource = true }: { item: InspectionListItem; to: string; showSource?: boolean }) {
  const subject = inspectionSubject(item);
  return (
    <div className="min-w-0">
      <p className="flex items-center gap-2">
        <Link to={to} className="tabular rounded text-sm font-medium text-ink hover:text-brand-strong hover:underline">
          {item.code}
        </Link>
        {showSource && <SourceTag source={item.source} />}
        {item.kind === 'REINSPECTION' && (
          <span className="rounded bg-violet-tint px-1.5 py-px text-[11px] font-medium text-violet-strong">Re-inspection</span>
        )}
      </p>
      <p className="truncate text-sm text-ink-soft">{subject.title}</p>
      <p className="truncate text-xs text-muted">{subject.subtitle}</p>
    </div>
  );
}
