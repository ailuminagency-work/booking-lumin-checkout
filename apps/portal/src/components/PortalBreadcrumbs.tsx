import { createContext, useContext, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { sections } from '../connected/settings-sections';
import { PortalIcon } from './icons';
import './portal-breadcrumbs.css';

type Level = { target: string; label: string };
export const BreadcrumbDestinations = createContext<readonly Level[]>([]);

const detailLabels = new Map([
  ['/bookings', 'Booking details'], ['/customers', 'Customer details'], ['/leads', 'Lead details'],
  ['/payments', 'Payment details'], ['/services', 'Service details'], ['/services/resources', 'Resource details'],
]);
const pageLabels = new Map([
  ['/bookings/legacy', 'Earlier bookings'], ['/services/new', 'New offering'], ['/services/categories', 'Categories'],
  ['/settings/business-type', 'Business type & template'], ['/media', 'Media library'], ['/policies', 'Policies & Agreements'],
]);

// Only use enabled destinations as parents. Never turn a record ID or a query parameter into display text.
function trail(path: string, destinations: readonly Level[]): Level[] {
  const home = destinations.find(item => item.target === '/');
  if (!home || path === '/') return home ? [home] : [];
  const levels = [home];
  let parent = '';
  for (const part of path.slice(1).split('/')) {
    const target = `${parent}/${part}`;
    const section = parent === '/settings' && Object.hasOwn(sections, part) ? sections[part as keyof typeof sections][0] : undefined;
    const destination = destinations.find(item => item.target === target);
    const serviceParent = parent === '/services' && path === `${target}/edit`;
    if (target !== path && !destination && !serviceParent) return [];
    const label = destination?.label ?? pageLabels.get(target) ?? section
      ?? (part === 'edit' && /^\/services\/[^/]+$/.test(parent) ? 'Edit service' : detailLabels.get(parent));
    if (!label) return [];
    levels.push({ target, label });
    parent = target;
  }
  return levels;
}

const step = (index: number) => ({ '--e': index } as CSSProperties);
function Letters({ label, start }: { label: string; start: number }) {
  return <span className="bc1-label" aria-hidden="true">
    {Array.from(label, (letter, i) => <span key={i} className="bc1-char" style={{ '--i': i, '--e': start + i } as CSSProperties}>
      <span className="bc1-char-top">{letter}</span><span className="bc1-char-bottom">{letter}</span>
    </span>)}
  </span>;
}

function Separator({ index }: { index: number }) {
  return <span className="bc1-sep" aria-hidden="true" style={step(index)}><PortalIcon name="caretRight" size={12} /></span>;
}

export function PortalBreadcrumbs() {
  const path = useLocation().pathname.replace(/\/+$/, '') || '/';
  const destinations = useContext(BreadcrumbDestinations);
  const levels = trail(path, destinations);
  const nav = useRef<HTMLElement>(null);
  const previous = useRef<Level[]>([]);
  const [leaving, setLeaving] = useState<Level[]>([]);

  // React Router navigates immediately. Only decorative copies survive a return to an ancestor.
  useLayoutEffect(() => {
    const old = previous.current;
    previous.current = levels;
    const element = nav.current;
    if (!element) return;
    const back = old.length > levels.length && levels.every((level, i) => old[i]?.target === level.target);
    setLeaving(back ? old.slice(levels.length) : []);
    const frame = requestAnimationFrame(() => element.classList.add(back ? 'bc1-back' : 'bc1-play'));
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const timer = back ? window.setTimeout(() => setLeaving([]), reduced ? 150 : 500) : undefined;
    return () => { cancelAnimationFrame(frame); window.clearTimeout(timer); };
  }, [path, levels.length]);

  if (!levels.length) return null;
  let entrance = 0;
  let exit = 0;
  return <nav key={path} ref={nav} className="bc1-nav" aria-label="Breadcrumb">
    <ol className="bc1-list">
      {levels.map(({ target, label }, i) => {
        const current = i === levels.length - 1;
        const separator = i > 0 && <Separator index={entrance++} />;
        const start = entrance;
        entrance += Array.from(label).length;
        return <li key={target} className={current ? 'bc1-item bc1-item-current' : 'bc1-item'}>
          {separator}
          {current ? <span className="bc1-current" aria-current="page" style={step(start)}>{label}</span> :
            <Link className="bc1-link" to={target} data-text={label}
              onMouseDown={event => { if (event.button === 0) event.currentTarget.dataset.bc1Locked = ''; }}
              onMouseLeave={event => { delete event.currentTarget.dataset.bc1Locked; }}>
              <span className="bc1-sr">{label}</span><Letters label={label} start={start} />
            </Link>}
        </li>;
      })}
    </ol>
    {leaving.length > 0 && <div className="bc1-leaving" aria-hidden="true">
      <div>{leaving.map(({ target, label }, i) => {
        const start = exit;
        exit += Array.from(label).length;
        return <span key={target} className={i === leaving.length - 1 ? 'bc1-current' : 'bc1-link'}>
          <Separator index={start} /><Letters label={label} start={start} />
        </span>;
      })}</div>
    </div>}
  </nav>;
}
