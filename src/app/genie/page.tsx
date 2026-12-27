import type { Metadata } from 'next';
import GenieClient from '@/components/GenieClient';

export const metadata: Metadata = {
  title: 'Genie — Twiggy Genie',
  description: 'Chat with Twiggy Genie and watch the kitchen ticket build itself.',
};

export default function GeniePage() {
  return <GenieClient />;
}
