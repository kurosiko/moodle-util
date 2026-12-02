import { runCourseSync, queryMoodle } from './src/lib/moodle';
import { getConfig } from './src/lib/store';

async function main() {
  const config = getConfig();
  if (!config) {
    console.error('No config found. Please login first via the web UI.');
    return;
  }

  console.log('=== Moodle Course Archiver ===');
  console.log(`Site: ${config.sitename} (${config.moodleUrl})`);
  console.log(`User: ${config.fullname}`);

  // Get all courses
  console.log('\nFetching enrolled courses...');
  const result = await queryMoodle(config.moodleUrl, config.token, 'core_enrol_get_users_courses', {
    userid: config.userid
  });

  if (!Array.isArray(result)) {
    console.error('Failed to fetch courses');
    return;
  }

  const courses = result as Array<{ id: number; shortname: string; fullname: string }>;
  console.log(`\nFound ${courses.length} courses:`);
  courses.forEach((c, i: number) => {
    console.log(`  ${i + 1}. [${c.id}] ${c.shortname} - ${c.fullname}`);
  });

  // Sync the first course
  const targetCourse = courses[0];
  if (!targetCourse?.id) {
    console.error('No courses found');
    return;
  }
  console.log(`\n=== Starting archive for: ${targetCourse.fullname} ===`);
  console.log('This will download all files, links, and pages organized by section...\n');

  try {
    await runCourseSync(targetCourse.id);
    console.log('\n=== Archive completed successfully! ===');
    console.log(`Files saved to: archive/${targetCourse.fullname.replace(/[\\/:*?"<>|]/g, '_')}/`);
  } catch (error: unknown) {
    console.error('\n=== Archive failed ===', error instanceof Error ? error.message : String(error));
  }
}

main();
