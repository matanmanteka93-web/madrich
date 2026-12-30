import { api, guarded } from '@/server';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ token: string }> };
export const POST = (_: Request, { params }: Ctx) => guarded(async () => api().markViewed((await params).token));
