import {expect,it,vi} from 'vitest';
import {fireEvent,render,within} from '@testing-library/react';
import {SandboxPayment} from './sandbox-payment';

it('defaults to the original test provider and never gathers credentials or shows a receipt',()=>{
  const pay=vi.fn();
  const view=render(<SandboxPayment onPay={pay}/>);
  expect(view.getByText('Use fictional details. This test payment cannot charge a card.')).toBeTruthy();
  expect((view.getByRole('radio',{name:'Approved test card'}) as HTMLInputElement).checked).toBe(true);
  expect(view.container.querySelector('input:not([type=radio]),textarea')).toBeNull();
  expect(pay).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole('button',{name:'Pay with test provider'}));
  expect(pay.mock.calls).toEqual([[false]]);
  expect(view.queryByText(/Booking confirmed/i)).toBeNull();
});

it('keeps selections local to each widget, sends a decline only on pay and allows changing back',()=>{
  const first=vi.fn(),second=vi.fn();
  const view=render(<><SandboxPayment onPay={first}/><SandboxPayment onPay={second}/></>);
  const [a,b]=view.getAllByRole('group',{name:'Choose a test card'});
  const decline=within(a!).getByRole('radio',{name:'Declined test card'}) as HTMLInputElement;
  const standard=within(b!).getByRole('radio',{name:'Approved test card'}) as HTMLInputElement;
  fireEvent.click(decline);
  expect(decline.checked).toBe(true);
  expect(standard.checked).toBe(true);
  expect(first).not.toHaveBeenCalled();
  const [pay]=view.getAllByRole('button',{name:'Pay with test provider'});
  fireEvent.click(pay!);
  fireEvent.click(within(a!).getByRole('radio',{name:'Approved test card'}));
  fireEvent.click(pay!);
  expect(first.mock.calls).toEqual([[true],[false]]);
  expect(second).not.toHaveBeenCalled();
});

it('honours the outer checkout lock during a request',()=>{
  const view=render(<fieldset disabled><SandboxPayment onPay={vi.fn()}/></fieldset>);
  for(const el of view.container.querySelectorAll('input,button'))expect(el.matches(':disabled')).toBe(true);
});
