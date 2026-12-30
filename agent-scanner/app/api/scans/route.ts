import { api, guarded } from '@/server';
export const dynamic = 'force-dynamic';
export const POST = (req: Request) => guarded(() => api().createScan(req));
