import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { queryMoodle } from '@/lib/moodle';
import { getConfig, getHistory } from '@/lib/store';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Helper to calculate disk statistics of the archive folder recursively
function getArchiveStats(): { filesCount: number; sizeBytes: number } {
  const archiveDir = path.join(process.cwd(), 'archive');
  let filesCount = 0;
  let sizeBytes = 0;

  if (!fs.existsSync(archiveDir)) {
    return { filesCount, sizeBytes };
  }

  function walk(currentPath: string) {
    try {
      const stats = fs.statSync(currentPath);
      if (stats.isFile()) {
        // Skip hidden files
        if (!path.basename(currentPath).startsWith('.')) {
          filesCount++;
          sizeBytes += stats.size;
        }
      } else if (stats.isDirectory()) {
        const files = fs.readdirSync(currentPath);
        for (const file of files) {
          walk(path.join(currentPath, file));
        }
      }
    } catch {
      // Ignore reading errors for specific files
    }
  }

  walk(archiveDir);
  return { filesCount, sizeBytes };
}

export async function GET() {
  try {
    const config = getConfig();
    if (!config) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // 1. Fetch courses from Moodle
    const moodleCourses = await queryMoodle(config.moodleUrl, config.token, 'core_enrol_get_users_courses', {
      userid: config.userid
    });

    if (!moodleCourses || !Array.isArray(moodleCourses)) {
      return NextResponse.json({ error: 'Failed to retrieve courses list from Moodle.' }, { status: 500 });
    }

    // 2. Fetch local history and calculate stats
    const history = getHistory();
    const diskStats = getArchiveStats();

    // 3. Merge course data with sync status/history
    const courses = (moodleCourses as Array<Record<string, unknown>>).map((course) => {
      const courseId = Number(course.id);
      const courseHistory = history.courses[courseId] || {
        courseId,
        lastSynced: null,
        fileCount: 0,
        status: 'none'
      };

      return {
        id: courseId,
        fullname: String(course.fullname || course.displayname || ''),
        shortname: String(course.shortname || ''),
        idnumber: String(course.idnumber || ''),
        summary: String(course.summary || ''),
        lastSynced: courseHistory.lastSynced,
        fileCount: courseHistory.fileCount,
        status: courseHistory.status
      };
    });

    return NextResponse.json({
      courses,
      stats: {
        totalCourses: courses.length,
        archivedCoursesCount: Object.values(history.courses).filter(c => c.status === 'success').length,
        totalFilesCount: diskStats.filesCount,
        totalSizeBytes: diskStats.sizeBytes,
        archivePath: path.join(process.cwd(), 'archive')
      }
    });

  } catch (error: unknown) {
    console.error('Courses API Error:', error);
    return NextResponse.json(
      { error: errorMessage(error) || 'Failed to retrieve courses.' },
      { status: 500 }
    );
  }
}
