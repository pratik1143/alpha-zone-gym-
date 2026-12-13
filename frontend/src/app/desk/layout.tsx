import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Front Desk | Alpha Zone Gym',
  robots: { index: false, follow: false },
};

export default function DeskLayout({ children }: { children: React.ReactNode }) {
  return children;
}
