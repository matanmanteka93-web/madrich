import type { Metadata } from 'next';
import { ReportView } from '../../components/ReportView';

export const metadata: Metadata = { title: 'Store report', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default async function ReportPage({ params }: { params: Promise<{ token: string }> }) {
  return <main className="page"><ReportView token={(await params).token} /></main>;
}
