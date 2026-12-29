import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { SiteVariant, siteContrast, type SiteProfile, type JourneyContract } from '@lumin/workflow';
import {JourneyPhotos,type JourneyAppearance} from './JourneyPresentation';
import { JourneySurface } from './JourneySurface';

// EXAMPLES ONLY. The preview contract grants no transaction capabilities.
// A selected example never changes the published contract or creates a receipt.
const examples: Record<SiteVariant, readonly [string, string]> = {
  LOADING: ['Loading', 'Checking the published experience.'],
  READY: ['Ready', 'Try the form with fictional details.'],
  SELECTED: ['Selection made', 'Check current availability before reserving.'],
  NO_AVAILABILITY: ['No availability', 'Choose another date or time.'],
  RESOURCE_CHANGED: ['Selection unavailable', 'Check availability again and choose a new option.'],
  HOLD_ACTIVE: ['Hold active', 'Review the details before the reservation hold expires.'],
  HOLD_EXPIRING: ['Hold expiring', 'Time is running out. Check the hold before paying.'],
  HOLD_EXPIRED: ['Hold expired', 'Check availability again before continuing.'],
  PRICE_CHANGED: ['Price changed', 'Review the updated quote before accepting it.'],
  VALIDATION_ERROR: ['Review your details', 'Check the required fields and correct any errors.'],
  PAYMENT_CREATING: ['Preparing payment', 'Wait for the payment details to load.'],
  PAYMENT_ACTION_REQUIRED: ['Payment action needed', 'Complete the verification requested by the payment provider.'],
  PAYMENT_PROCESSING: ['Payment processing', 'Wait for the payment result. Do not pay again.'],
  PAYMENT_FAILED: ['Payment failed', 'Review the payment method and check the latest status before retrying.'],
  PAYMENT_UNKNOWN: ['Payment status unknown', 'Do not pay again. Check the payment status or contact the business.'],
  CONFIRMING: ['Checking booking', 'Wait for the booking record to be verified.'],
  CONFIRMED: ['Confirmation', 'A confirmed reservation would show its verified booking reference here.'],
  TEMPORARY_ERROR: ['Temporarily unavailable', 'Check your connection and retry loading the form.'],
  RECOVERY: ['Recovering', 'Checking the last saved status before continuing.'],
};

type Props = {
  contract: JourneyContract;
  versionId?: string;
  profile: SiteProfile;
  variant: SiteVariant;
  appearance?:JourneyAppearance;
  onVariantChange?: (variant: SiteVariant) => void;
};

function theme(p: SiteProfile): CSSProperties {
  return {
    '--site-heading': JSON.stringify(p.headingFont),
    '--site-body': JSON.stringify(p.bodyFont),
    '--site-primary': p.primary, '--site-secondary': p.secondary,
    '--site-text': p.text, '--site-surface': p.surface,
    '--site-ink': siteContrast('#ffffff', p.primary) >= 4.5 ? '#fff' : '#000',
    '--site-radius': p.radius + 'px', '--site-spacing': p.spacing + 'px',
  } as CSSProperties;
}

// Only the presentation is shared. Website previews and transactional
// bookings supply their own controls and state independently.
export function AdaptedShell({profile, state, versionId, children}: {
  profile: SiteProfile; state: string; versionId?: string; children: ReactNode;
}) {
  const shell = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = shell.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const layout = width >= profile.desktop ? 'desktop' : width >= profile.tablet ? 'tablet'
    : width >= profile.mobile ? 'mobile' : 'compact';
  return <div ref={shell} className="adapted-journey" data-testid="adapted-journey" data-layout={layout}
    data-state={state} data-version={versionId} data-button={profile.button} data-input={profile.input}
    data-card={profile.card} data-motion={profile.motion} style={theme(profile)}>
    {children}
  </div>;
}

export function AdaptedJourney({contract, versionId, profile, variant, onVariantChange, appearance}: Props) {
  const selector = useRef<HTMLSelectElement>(null);
  const [generation, reset] = useState(0);
  const [title, guidance] = examples[variant];
  if(contract.inquiryOnly)return <AdaptedShell profile={profile} state="READY" versionId={versionId}>
    <JourneyPhotos appearance={appearance} name={contract.serviceName}/>
    <JourneySurface contract={contract} versionId={versionId}/>
  </AdaptedShell>;
  return <AdaptedShell profile={profile} state={variant} versionId={versionId}>
    <div className="site-preview">
      <strong>Staging preview · No reservations or payments</strong>
      {onVariantChange && <label>Example state
        <select ref={selector} value={variant} onChange={event => onVariantChange(SiteVariant.parse(event.target.value))}>
          {SiteVariant.options.map(s => <option key={s} value={s}>{examples[s][0]}</option>)}
        </select>
      </label>}
      <div role="status" aria-atomic="true" className="site-example">
        <strong>{variant === 'READY' ? title : 'Example · ' + title}</strong>
        <p>{guidance}</p>
      </div>
      {onVariantChange && variant !== 'READY' &&
        <button type="button" onClick={() => {onVariantChange('READY'); selector.current?.focus();}}>Return to form</button>}
      <button type="button" onClick={() => reset(value => value + 1)}>Reset preview fields</button>
    </div>
    <JourneyPhotos appearance={appearance} name={contract.serviceName}/>
    <JourneySurface calendar={appearance?.calendar} key={JSON.stringify([contract.tenantId, contract.serviceId, versionId, generation, contract.steps])}
      contract={contract} versionId={versionId} showProgress/>
  </AdaptedShell>;
}
