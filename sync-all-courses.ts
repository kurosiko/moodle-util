import { queryMoodle, queueCourseSyncs, syncStatuses } from './src/lib/moodle';
import { getConfig } from './src/lib/store';

async function main() {
  const config = getConfig();
  if (!config) {
    console.error('No config found. Please login first via the web UI.');
    return;
  }

  console.log('=== Moodle All Courses Archiver ===');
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

  const courseIds = courses.map((c) => c.id);
  console.log(`\n=== Starting parallel archive for ${courseIds.length} courses (max 20 concurrent) ===`);
  console.log('This will download all files, links, and pages organized by section...\n');

  // Queue all courses for parallel processing
  queueCourseSyncs(courseIds);

  // Wait for all to complete by polling
  console.log('Waiting for all courses to complete...\n');

  let completed = 0;
  const total = courseIds.length;

  while (completed < total) {
    await new Promise(r => setTimeout(r, 2000));

    let currentCompleted = 0;
    for (const id of courseIds) {
      const status = syncStatuses[id];
      if (status && !status.isSyncing) {
        currentCompleted++;
      }
    }

    if (currentCompleted > completed) {
      completed = currentCompleted;
      console.log(`Progress: ${completed}/${total} courses completed`);
    }
  }

  console.log('\n=== All archives completed! ===');
  for (const id of courseIds) {
    const status = syncStatuses[id];
    const course = courses.find((c) => c.id === id);
    if (status) {
      console.log(`  ${status.error ? '✗' : '✓'} ${course?.fullname || `Course ${id}`}: ${status.downloadedFiles}/${status.totalFiles} files ${status.error ? `- ERROR: ${status.error}` : ''}`);
    }
  }
}

main().catch(console.error);
