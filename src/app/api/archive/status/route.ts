import { NextResponse } from 'next/server';
import { syncStatuses, syncQueue, getQueueStatus } from '@/lib/moodle';
import { getConfig } from '@/lib/store';

export async function GET() {
  const config = getConfig();
  if (!config) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  return NextResponse.json({
    statuses: syncStatuses,
    queue: syncQueue,
    queueStatus: getQueueStatus()
  });
}
