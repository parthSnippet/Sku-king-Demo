import { ErpTab } from '../types/erp';

/** What the screen shows. It is kept in the address after the #, so Back, refresh and bookmarks work. */
export interface View {
  tab: ErpTab;
  /** Order number, work order number or product code. */
  id?: string;
  /** Part of the page. Its name has small letters only; that is how it differs from an id. */
  section?: string;
  /** Order statuses shown in the order list. */
  statuses?: string[];
  /** The to-do that led here. Its form is brought into view. Not part of the address. */
  step?: string;
}

/**
 * True for two parts of one page, such as its tabs. They share one place in the history, so that Back leaves the page.
 * The form for a new record is a page of its own.
 */
export function isSamePage(a: View, b: View): boolean {
  const form = (v: View) => (v.section?.startsWith('new') ? v.section : '');
  return a.tab === b.tab && a.id === b.id && form(a) === form(b);
}

const SLUGS: Record<ErpTab, string> = {
  dashboard: 'dashboard',
  orders: 'orders',
  estimation: 'cost-estimation',
  mes: 'work-orders',
  products: 'products',
  materials: 'stock',
  procurement: 'purchases',
  workforce: 'employees',
  'machines-costing': 'machines',
  reports: 'reports',
  access: 'users',
};

const isSection = (part: string) => /^[a-z-]+$/.test(part);

export function toHash(view: View): string {
  const path = [SLUGS[view.tab], view.id, view.section].filter((p): p is string => Boolean(p)).map(encodeURIComponent).join('/');
  const query = view.statuses?.length ? `?status=${view.statuses.map(encodeURIComponent).join(',')}` : '';
  return `#/${path}${query}`;
}

export function parseHash(hash: string): View | null {
  try {
    const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
    const [slug, ...rest] = path.split('/').filter(Boolean).map(decodeURIComponent);
    const tab = (Object.keys(SLUGS) as ErpTab[]).find((t) => SLUGS[t] === slug);
    if (!tab) return null;
    const status = query.split('&').find((q) => q.startsWith('status='))?.slice(7);
    return {
      tab,
      id: rest.find((p) => !isSection(p)),
      section: rest.find(isSection),
      statuses: status ? status.split(',').map(decodeURIComponent) : undefined,
    };
  } catch {
    return null; // A damaged address opens the last page instead.
  }
}
