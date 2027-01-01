import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import SolanaBridge, { isSolanaOrEvmTxHash, wormholescanTxUrl } from './SolanaBridge';
import {
  PORTAL_BRIDGE_URL,
  PORTAL_ETH_TO_SOL_URL,
  PORTAL_SOL_TO_ETH_URL,
  WORMHOLESCAN_UI,
} from '../wtt/constants';

const VALID_ETH_TX = '0x' + 'ab'.repeat(32);
const VALID_SOL_SIG = '5'.repeat(88);

describe('SolanaBridge helpers', () => {
  test('accepts valid Ethereum and Solana tx hashes and rejects malformed input', () => {
    expect(isSolanaOrEvmTxHash(VALID_ETH_TX)).toBe(true);
    expect(isSolanaOrEvmTxHash('  ' + VALID_SOL_SIG + '  ')).toBe(true);
    ['', '   ', '0x1234', 'not-a-hash', '<script>alert(1)</script>', '0'.repeat(88), null].forEach(
      (bad) => {
        expect(isSolanaOrEvmTxHash(bad)).toBe(false);
        expect(wormholescanTxUrl(bad)).toBeNull();
      }
    );
  });

  test('builds Wormholescan tx URLs for valid hashes', () => {
    expect(wormholescanTxUrl(VALID_ETH_TX)).toBe(WORMHOLESCAN_UI + '/#/tx/' + VALID_ETH_TX);
    expect(wormholescanTxUrl(VALID_SOL_SIG)).toBe(WORMHOLESCAN_UI + '/#/tx/' + VALID_SOL_SIG);
  });
});

describe('SolanaBridge component', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('renders both Portal Bridge deep links and the Resume Transaction recovery flow', () => {
    render(<SolanaBridge />);

    expect(screen.getByRole('link', { name: /Bridge to Solana/i })).toHaveAttribute(
      'href',
      PORTAL_ETH_TO_SOL_URL
    );
    expect(screen.getByRole('link', { name: /Bridge to Ethereum/i })).toHaveAttribute(
      'href',
      PORTAL_SOL_TO_ETH_URL
    );
    expect(screen.getByText(/Need to resume an unfinished transfer/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open Portal Bridge/i })).toHaveAttribute(
      'href',
      PORTAL_BRIDGE_URL
    );
    expect(screen.getByText(/Open History → Resume Transaction/i)).toBeInTheDocument();
  });

  test('validates tx hash before opening Wormholescan', () => {
    const openSpy = jest.spyOn(window, 'open').mockImplementation(() => null);
    render(<SolanaBridge />);

    const input = screen.getByLabelText(/Source transaction hash/i);
    const submit = screen.getByRole('button', { name: /Check on Wormholescan/i });

    fireEvent.change(input, { target: { value: 'invalid-hash' } });
    fireEvent.click(submit);
    expect(screen.getByRole('alert')).toHaveTextContent(/full Ethereum/i);
    expect(openSpy).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: VALID_SOL_SIG } });
    fireEvent.click(submit);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(openSpy).toHaveBeenCalledWith(
      WORMHOLESCAN_UI + '/#/tx/' + VALID_SOL_SIG,
      '_blank',
      'noopener,noreferrer'
    );
  });
});
