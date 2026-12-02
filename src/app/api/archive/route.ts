import { NextResponse } from 'next/server';
import { queueCourseSyncs, queryMoodle, setQueueConcurrency } from '@/lib/moodle';
import { getConfig } from '@/lib/store';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function POST(request: Request) {
  try {
    const config = getConfig();
    if (!config) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const { courseId, courseIds, all, concurrency } = body;

    if (concurrency && typeof concurrency === 'number') {
      setQueueConcurrency(concurrency);
    }

    let targetIds: number[] = [];

    if (all) {
      const moodleCourses = await queryMoodle(config.moodleUrl, config.token, 'core_enrol_get_users_courses', {
        userid: config.userid
      });
      if (moodleCourses && Array.isArray(moodleCourses)) {
        targetIds = (moodleCourses as Array<{ id: number }>).map((c) => c.id);
      }
    } else if (courseIds && Array.isArray(courseIds)) {
      targetIds = courseIds.map((id: unknown) => Number(id));
    } else if (courseId) {
      targetIds = [Number(courseId)];
    }

    if (targetIds.length === 0) {
      return NextResponse.json(
        { error: 'No valid course ID(s) provided to archive.' },
        { status: 400 }
      );
    }

    queueCourseSyncs(targetIds, config.id);

    return NextResponse.json({
      success: true,
      message: `Successfully queued ${targetIds.length} course(s) for archiving.`,
      concurrency: concurrency || 20
    });

  } catch (error: unknown) {
    console.error('Archive Trigger API Error:', error);
    return NextResponse.json(
      { error: errorMessage(error) || 'Failed to start archiving.' },
      { status: 500 }
    );
  }
}
