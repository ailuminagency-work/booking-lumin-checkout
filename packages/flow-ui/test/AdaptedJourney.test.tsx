// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {SiteVariant} from '@lumin/workflow';
import {AdaptedJourney} from '../src/AdaptedJourney';
import {websiteFixture} from './adaptedJourneyFixture';

afterEach(cleanup);

it('renders every variant explicitly as a staging example without transaction controls', () => {
  const binding = websiteFixture();
  const {rerender} = render(<AdaptedJourney {...binding} variant="READY"/>);
  for (const variant of SiteVariant.options) {
    rerender(<AdaptedJourney {...binding} variant={variant}/>);
    const shell = screen.getByTestId('adapted-journey');
    expect(shell.dataset.state).toBe(variant);
    expect(shell.textContent).toContain('Staging preview');
    expect(shell.style.getPropertyValue('--site-primary')).toBe('#123456');
    expect(shell.style.getPropertyValue('--site-radius')).toBe('24px');
    expect(shell.dataset.input).toBe('filled');
    expect(screen.getByTestId('journey-surface').dataset.version).toBe(binding.versionId);
    expect(screen.getByRole('status').textContent).toContain(variant === 'READY' ? 'Ready' : 'Example');
    if (variant === 'PAYMENT_UNKNOWN') expect(screen.getByRole('status').textContent).toContain('Do not pay again');
    expect(screen.getByRole('button').textContent).toBe('Reset preview fields');
    expect(shell.textContent).not.toContain('Internal bay');
  }
});

it('keeps conditional answers across style-only changes and clears hidden or switched-version answers', () => {
  const binding = websiteFixture();
  const {rerender} = render(<AdaptedJourney {...binding} variant="READY"/>);
  const location = () => screen.getByLabelText('Service location');
  const choose = (value: string) => fireEvent.change(location(), {target: {value}});
  const progress = () => screen.getByRole('progressbar') as HTMLProgressElement;
  const max = progress().max, initial = progress().value;
  expect(screen.queryByLabelText('Service address')).toBeNull();
  choose('mobile');
  expect(progress().max).toBe(max + 1);
  fireEvent.change(screen.getByLabelText('Service address'), {target: {value: 'Fictional street'}});
  expect(progress().value).toBe(initial + 2);
  const profile = {...binding.profile, primary: '#612345', radius: 10};
  rerender(<AdaptedJourney {...binding} profile={profile} variant="HOLD_EXPIRED"/>);
  expect(screen.getByDisplayValue('Fictional street')).toBeTruthy();
  expect(screen.getByTestId('adapted-journey').style.getPropertyValue('--site-radius')).toBe('10px');
  choose('shop');
  expect(progress().max).toBe(max);
  choose('mobile');
  expect((screen.getByLabelText('Service address') as HTMLInputElement).value).toBe('');
  rerender(<AdaptedJourney {...binding} versionId={binding.installationId} variant="READY"/>);
  expect(screen.queryByLabelText('Service address')).toBeNull();
  expect(progress().value).toBe(initial);
});

it('allows switching and resetting an example without starting a transaction', () => {
  const binding = websiteFixture(), onVariantChange = vi.fn();
  render(<AdaptedJourney {...binding} variant="PRICE_CHANGED" onVariantChange={onVariantChange}/>);
  fireEvent.change(screen.getByLabelText('Example state'), {target: {value: 'HOLD_EXPIRED'}});
  fireEvent.change(screen.getByLabelText('Full name'), {target: {value: 'Synthetic guest'}});
  fireEvent.click(screen.getByRole('button', {name: 'Reset preview fields'}));
  expect((screen.getByLabelText('Full name') as HTMLInputElement).value).toBe('');
  fireEvent.click(screen.getByRole('button', {name: 'Return to form'}));
  expect(document.activeElement).toBe(screen.getByLabelText('Example state'));
  expect(onVariantChange.mock.calls).toEqual([['HOLD_EXPIRED'], ['READY']]);
});
