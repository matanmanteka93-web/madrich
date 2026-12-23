import { api, guarded } from '@/server';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ token: string }> };
export const POST = (req: Request, { params }: Ctx) => guarded(async () => api().createLead((await params).token, req));
