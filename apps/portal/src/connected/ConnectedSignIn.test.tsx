import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import type {FormEvent} from 'react';
import {ConnectedSignIn} from './ConnectedSignIn';

afterEach(cleanup);

function signInProps() {
  return {
    email: 'synthetic-owner@example.test',
    password: 'synthetic-password',
    busy: false,
    error: '',
    staging: true,
    onEmailChange: vi.fn(),
    onPasswordChange: vi.fn(),
    onEmailSignIn: vi.fn((event: FormEvent) => event.preventDefault()),
    onGoogleSignIn: vi.fn(),
  };
}

it('keeps password visibility a reversible action without submitting credentials', () => {
  const props = signInProps();
  render(<ConnectedSignIn {...props} />);
  const password = screen.getByLabelText('Password', {exact:true});
  expect(password).toHaveAttribute('type','password');
  fireEvent.click(screen.getByRole('button',{name:'Show password'}));
  expect(password).toHaveAttribute('type','text');
  fireEvent.click(screen.getByRole('button',{name:'Hide password'}));
  expect(password).toHaveAttribute('type','password');
  expect(props.onEmailSignIn).not.toHaveBeenCalled();
  expect(props.onGoogleSignIn).not.toHaveBeenCalled();
});

it.each([
  {control:'Sign in', method:'onEmailSignIn', status:'Signing in…'},
  {control:'Continue with Google', method:'onGoogleSignIn', status:'Opening Google…'},
] as const)('shows the pending $control state, blocks more attempts and permits retry after a reported failure', ({control,method,status}) => {
  const props = signInProps();
  const {rerender} = render(<ConnectedSignIn {...props} />);
  fireEvent.click(screen.getByRole('button',{name:control}));
  rerender(<ConnectedSignIn {...props} busy />);
  expect(screen.getByRole('status')).toHaveTextContent(status);
  expect(screen.getByLabelText('Email', {exact:true})).toBeDisabled();
  expect(screen.getByRole('button',{name:'Continue with Google'})).toBeDisabled();
  expect(props[method]).toHaveBeenCalledTimes(1);
  rerender(<ConnectedSignIn {...props} error="Sign-in could not be completed." />);
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByRole('alert')).toHaveTextContent('Sign-in could not be completed.');
  const retry = screen.getByRole('button',{name:control});
  expect(retry).toBeEnabled();
  fireEvent.click(retry);
  expect(props[method]).toHaveBeenCalledTimes(2);
});
