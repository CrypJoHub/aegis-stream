import './globals.css';
export const metadata = {
  title: 'Aegis Stream — Yield-Bearing Programmable Escrow on Soroban',
  description: 'Per-second USDC streams and atomic DvP escrow for humans and AI agents, earning vault yield while funds wait.',
};
export default function RootLayout({ children }) {
  return <html lang="en"><body>{children}</body></html>;
}
