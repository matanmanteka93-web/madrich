import { api, guarded } from '@/server';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ token: string }> };
export const GET = (_: Request, { params }: Ctx) => guarded(async () => api().getReport((await params).token));
export const DELETE = (_: Request, { params }: Ctx) => guarded(async () => api().deleteReport((await params).token));
