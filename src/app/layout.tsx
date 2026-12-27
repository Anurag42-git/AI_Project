import { Anek_Latin } from 'next/font/google';
import type { Metadata } from 'next';
import './globals.css';

const anek = Anek_Latin({
  subsets: ['latin'],
  variable: '--font-anek',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Twiggy Genie',
  description: 'Order food in 6 Indian cities through chat or any MCP client.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={anek.variable}>{children}</body>
    </html>
  );
}
