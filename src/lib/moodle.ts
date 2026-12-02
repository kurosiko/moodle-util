import fs from 'fs';
import path from 'path';
import {
  getConfig,
  getActiveAccountId,
  updateCourseHistory,
  addDownloadedFile
} from './store';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Helper to normalize and clean Moodle URL
export function normalizeUrl(url: string): string {
  let cleaned = url.trim();
  if (!/^https?:\/\//i.test(cleaned)) {
    cleaned = 'https://' + cleaned;
  }
  // Remove trailing slashes
  cleaned = cleaned.replace(/\/+$/, '');
  return cleaned;
}

// Function to get API token using username and password
export async function fetchToken(moodleUrl: string, username: string, password: string): Promise<string> {
  const normalizedUrl = normalizeUrl(moodleUrl);
  const loginUrl = `${normalizedUrl}/login/token.php`;

  const params = new URLSearchParams();
  params.append('username', username);
  params.append('password', password);
  params.append('service', 'moodle_mobile_app');

  try {
    const response = await fetch(loginUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    const data = await response.json() as Record<string, unknown>;

    if (data.errorcode) {
      throw new Error(String(data.error || data.errorcode));
    }

    if (data.error) {
      throw new Error(String(data.error));
    }

    if (!data.token) {
      throw new Error('Could not retrieve token. Please check username and password.');
    }

    return String(data.token);
  } catch (error: unknown) {
    console.error('fetchToken error:', error);
    throw new Error(errorMessage(error) || 'Connection failed.');
  }
}

// Helper to query Moodle REST API
export async function queryMoodle(
  moodleUrl: string,
  token: string,
  wsfunction: string,
  params: Record<string, string | number> = {}
): Promise<unknown> {
  const normalizedUrl = normalizeUrl(moodleUrl);
  const apiUrl = new URL(`${normalizedUrl}/webservice/rest/server.php`);

  apiUrl.searchParams.append('wstoken', token);
  apiUrl.searchParams.append('wsfunction', wsfunction);
  apiUrl.searchParams.append('moodlewsrestformat', 'json');

  for (const [key, value] of Object.entries(params)) {
    apiUrl.searchParams.append(key, String(value));
  }

  try {
    const response = await fetch(apiUrl.toString());
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    const data = await response.json() as Record<string, unknown>;

    if (data && typeof data === 'object' && (data.exception || data.errorcode)) {
      throw new Error(String(data.message || data.errorcode));
    }

    return data;
  } catch (error: unknown) {
    console.error(`queryMoodle ${wsfunction} error:`, error);
    throw new Error(errorMessage(error) || `Failed to fetch API: ${wsfunction}`);
  }
}

// -------------------------------------------------------------
// In-Memory Progress Tracker for Background Sync Jobs
// -------------------------------------------------------------

export interface SyncStatus {
  courseId: number;
  courseName: string;
  progress: number;
  totalFiles: number;
  downloadedFiles: number;
  currentFile: string;
  isSyncing: boolean;
  logs: string[];
  error: string | null;
}

const globalForSync = global as unknown as {
  syncStatuses?: Record<number, SyncStatus>;
};

if (!globalForSync.syncStatuses) {
  globalForSync.syncStatuses = {};
}

export const syncStatuses = globalForSync.syncStatuses;

// Helper to add logs to status
function logToSync(courseId: number, message: string, type: 'info' | 'success' | 'warn' | 'error' | 'download' = 'info') {
  const status = syncStatuses[courseId];
  if (status) {
    const timestamp = new Date().toLocaleTimeString();
    const prefix = `[${timestamp}] `;
    status.logs.push(`${prefix}${type.toUpperCase()}: ${message}`);
    // Cap logs to last 500 lines to avoid memory leak
    if (status.logs.length > 500) {
      status.logs.shift();
    }
  }
  console.log(`[Course ${courseId}] ${message}`);
}

// Sanitize filename or directory name
export function sanitizePathSegment(name: string): string {
  if (!name) return 'unnamed';
  let sanitized = name
    .replace(/[\\/:*?"<>|]/g, '_') // Replace filesystem invalid characters
    .trim();

  // Cap length to avoid path length limits
  if (sanitized.length > 100) {
    sanitized = sanitized.substring(0, 100);
  }
  return sanitized || 'unnamed';
}

// Ensure full recursive directory creation
function ensureDir(dirPath: string) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

// Main background sync task
export async function runCourseSync(courseId: number, accountId?: string): Promise<void> {
  const config = getConfig();
  if (!config) {
    throw new Error('No configuration found. Please log in first.');
  }
  const aid = accountId || config.id;

  if (syncStatuses[courseId]?.isSyncing) {
    return;
  }

  const existingStatus = syncStatuses[courseId];
  syncStatuses[courseId] = {
    courseId,
    courseName: existingStatus?.courseName || `Course #${courseId}`,
    progress: 0,
    totalFiles: 0,
    downloadedFiles: 0,
    currentFile: 'Initializing sync...',
    isSyncing: true,
    logs: existingStatus?.logs || [],
    error: null
  };

  updateCourseHistory(courseId, { status: 'syncing' }, aid);

  try {
      logToSync(courseId, 'Fetching course metadata...', 'info');

      // Get site info and course list to resolve course name
      const siteInfo = await queryMoodle(config.moodleUrl, config.token, 'core_webservice_get_site_info') as { userid: number };
      const courses = await queryMoodle(config.moodleUrl, config.token, 'core_enrol_get_users_courses', {
        userid: siteInfo.userid
      });

      const courseObj = (courses as Array<Record<string, unknown>>).find((c) => c.id === courseId);
      const rawCourseName = courseObj ? String(courseObj.fullname || courseObj.displayname || '') : `Course_${courseId}`;
      const courseName = sanitizePathSegment(rawCourseName);

      // Update status info
      syncStatuses[courseId].courseName = rawCourseName;
      logToSync(courseId, `Resolved course name: "${rawCourseName}"`, 'info');

      // Fetch sections & modules
      logToSync(courseId, 'Retrieving course contents structure...', 'info');
      const sections = await queryMoodle(config.moodleUrl, config.token, 'core_course_get_contents', {
        courseid: courseId
      });

      if (!sections || !Array.isArray(sections)) {
        throw new Error('Failed to retrieve course contents. Format invalid.');
      }

      // Base path for this course archive
      const ARCHIVE_BASE_DIR = path.join(process.cwd(), 'archive', courseName);
      ensureDir(ARCHIVE_BASE_DIR);

      // Define archive tasks to run
      interface ArchiveTask {
        type: 'file' | 'link' | 'page' | 'text';
        name: string;
        destDir: string;
        url?: string;
        content?: string;
        fileSize?: number;
      }

      const tasks: ArchiveTask[] = [];

      for (const section of sections) {
        if (!section.modules || !Array.isArray(section.modules)) continue;

        const sectionName = sanitizePathSegment(section.name || `Section_${section.id}`);
        const sectionDir = path.join(ARCHIVE_BASE_DIR, sectionName);

        for (const mod of section.modules) {
          // Skip invisible modules
          if (mod.visible === 0) continue;

          const modName = sanitizePathSegment(mod.name || `Resource_${mod.id}`);

          if (mod.modname === 'resource' && mod.contents) {
            // Standard file resource
            for (const content of mod.contents) {
              if (content.type === 'file' && content.fileurl) {
                tasks.push({
                  type: 'file',
                  name: content.filename || modName,
                  destDir: sectionDir,
                  url: content.fileurl,
                  fileSize: content.filesize
                });
              }
            }
          }
          else if (mod.modname === 'folder' && mod.contents) {
            // Folder resource: download all contents inside a subfolder
            const folderDir = path.join(sectionDir, modName);
            for (const content of mod.contents) {
              if (content.type === 'file' && content.fileurl) {
                tasks.push({
                  type: 'file',
                  name: content.filename || 'unnamed_file',
                  destDir: folderDir,
                  url: content.fileurl,
                  fileSize: content.filesize
                });
              }
            }
          }
          else if (mod.modname === 'url' && mod.contents) {
            // External URL link resource
            for (const content of mod.contents) {
              if (content.type === 'url' && content.fileurl) {
                tasks.push({
                  type: 'link',
                  name: `${modName}.url`,
                  destDir: sectionDir,
                  url: content.fileurl
                });
              }
            }
            // Fallback: use module url if content doesn't list it
            if (mod.url && tasks.filter(t => t.destDir === sectionDir && t.name.startsWith(modName)).length === 0) {
              tasks.push({
                type: 'link',
                name: `${modName}.url`,
                destDir: sectionDir,
                url: mod.url
              });
            }
          }
          else if (mod.modname === 'page' && mod.contents) {
            // Moodle page resource
            for (const content of mod.contents) {
              if (content.type === 'file' && content.fileurl && content.filename === 'index.html') {
                // Pages contents are sometimes served as files, download them
                tasks.push({
                  type: 'file',
                  name: `${modName}.html`,
                  destDir: sectionDir,
                  url: content.fileurl
                });
              }
            }
            // If page content description contains HTML text, we save description
            if (mod.description || mod.intro) {
              tasks.push({
                type: 'page',
                name: `${modName}_info.html`,
                destDir: sectionDir,
                content: mod.description || mod.intro
              });
            }
          }
          else {
            // For other modules (e.g. forum, assignment, quiz)
            // Save their intro description text as an html file so the user can read the context/details offline.
            const textContent = mod.description || mod.intro || mod.summary;
            if (textContent) {
              tasks.push({
                type: 'page',
                name: `[${mod.modname.toUpperCase()}] ${modName}.html`,
                destDir: sectionDir,
                content: textContent
              });
            }
          }
        }
      }

      const total = tasks.length;
      syncStatuses[courseId].totalFiles = total;
      logToSync(courseId, `Discovered ${total} items to archive. Starting download loop...`, 'info');

      if (total === 0) {
        logToSync(courseId, 'No items found in this course to archive.', 'warn');
        syncStatuses[courseId].progress = 100;
        syncStatuses[courseId].isSyncing = false;
        syncStatuses[courseId].currentFile = 'Finished (No items)';
        updateCourseHistory(courseId, {
          lastSynced: new Date().toISOString(),
          fileCount: 0,
          status: 'success'
        }, aid);
        return;
      }

      let downloadedCount = 0;
      let activeIndex = 0;
      const CONCURRENCY = 20;

      const runWorker = async () => {
        while (activeIndex < tasks.length) {
          // Stop if sync status is no longer syncing (e.g. cancelled)
          if (!syncStatuses[courseId]?.isSyncing) {
            break;
          }

          const taskIndex = activeIndex++;
          if (taskIndex >= tasks.length) break;

          const task = tasks[taskIndex];
          const destPath = path.join(task.destDir, task.name);
          ensureDir(task.destDir);

          syncStatuses[courseId].currentFile = `Archiving: ${task.name}`;

          try {
            if (task.type === 'file' && task.url) {
              // Download File
              const authenticatedUrl = `${task.url}${task.url.includes('?') ? '&' : '?'}token=${config.token}`;

              // Smart caching: Check if file already exists with same size
              let shouldDownload = true;
              if (fs.existsSync(destPath)) {
                if (task.fileSize !== undefined) {
                  const stats = fs.statSync(destPath);
                  if (stats.size === task.fileSize) {
                    shouldDownload = false;
                    logToSync(courseId, `[Skip] Already downloaded (same size): ${task.name}`, 'info');
                  }
                }
              }

              if (shouldDownload) {
                logToSync(courseId, `Downloading: ${task.name}...`, 'download');
                const res = await fetch(authenticatedUrl);
                if (!res.ok) {
                  throw new Error(`Download failed with status: ${res.status}`);
                }
                const buffer = await res.arrayBuffer();
                fs.writeFileSync(destPath, Buffer.from(buffer));
                logToSync(courseId, `✓ Downloaded: ${task.name}`, 'success');
                addDownloadedFile(task.url, aid);
              }
            }
            else if (task.type === 'link' && task.url) {
              // Create Internet Shortcut Link File (.url)
              logToSync(courseId, `Archiving link shortcut: ${task.name}...`, 'info');
              const linkContent = `[InternetShortcut]\r\nURL=${task.url}\r\n`;
              fs.writeFileSync(destPath, linkContent, 'utf8');
              logToSync(courseId, `✓ Created link: ${task.name}`, 'success');
            }
            else if (task.type === 'page' && task.content) {
              // Create HTML content Page
              logToSync(courseId, `Archiving text page: ${task.name}...`, 'info');
              const pageHtml = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${task.name}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; line-height: 1.6; max-width: 800px; margin: 40px auto; padding: 0 20px; color: #171717; background-color: #ffffff; }
    h1, h2, h3 { color: #0f141c; border-bottom: 1px solid #eaecef; padding-bottom: 0.3em; }
    .content-box { border: 1px solid #e1e4e6; padding: 20px; border-radius: 6px; background-color: #fafbfc; }
    a { color: #0366d6; text-decoration: none; }
    a:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <h1>${task.name.replace(/\.html$/, '')}</h1>
  <div class="content-box">
    ${task.content}
  </div>
</body>
</html>`;
              fs.writeFileSync(destPath, pageHtml.trim(), 'utf8');
              logToSync(courseId, `✓ Created HTML page: ${task.name}`, 'success');
            }

            downloadedCount++;
            syncStatuses[courseId].downloadedFiles = downloadedCount;
            syncStatuses[courseId].progress = Math.round((downloadedCount / total) * 100);

            updateCourseHistory(courseId, {
              fileCount: downloadedCount,
              lastSynced: new Date().toISOString()
            }, aid);

          } catch (fileErr: unknown) {
            logToSync(courseId, `Failed to archive item "${task.name}": ${errorMessage(fileErr)}`, 'error');
            // Advance progress counters even on failure so the process doesn't get stuck
            downloadedCount++;
            syncStatuses[courseId].downloadedFiles = downloadedCount;
            syncStatuses[courseId].progress = Math.round((downloadedCount / total) * 100);
          }
        }
      };

      // Start concurrent workers
      const workers = Array.from({ length: Math.min(CONCURRENCY, total) }, () => runWorker());
      await Promise.all(workers);

      logToSync(courseId, 'Course sync completed successfully!', 'success');
      syncStatuses[courseId].isSyncing = false;
      syncStatuses[courseId].progress = 100;
      syncStatuses[courseId].currentFile = 'Finished successfully';

      updateCourseHistory(courseId, {
        lastSynced: new Date().toISOString(),
        fileCount: downloadedCount,
        status: 'success'
      }, aid);

    } catch (err: unknown) {
      const message = errorMessage(err);
      logToSync(courseId, `Sync failed with error: ${message}`, 'error');
      if (syncStatuses[courseId]) {
        syncStatuses[courseId].isSyncing = false;
        syncStatuses[courseId].error = message;
        syncStatuses[courseId].currentFile = 'Sync failed';
      }
      updateCourseHistory(courseId, { status: 'failed' }, aid);
    }
}

// -------------------------------------------------------------
// Parallel Queue Manager for archiving multiple courses
// -------------------------------------------------------------
const globalForQueue = global as unknown as {
  queue?: number[];
  isProcessingQueue?: boolean;
  activeWorkers?: number;
  maxConcurrency?: number;
};

if (!globalForQueue.queue) {
  globalForQueue.queue = [];
}
globalForQueue.isProcessingQueue = false;
globalForQueue.activeWorkers = 0;
globalForQueue.maxConcurrency = 20;

export const syncQueue = globalForQueue.queue;

export function getQueueStatus() {
  return {
    queue: globalForQueue.queue || [],
    activeWorkers: globalForQueue.activeWorkers || 0,
    maxConcurrency: globalForQueue.maxConcurrency || 20,
    isProcessing: globalForQueue.isProcessingQueue || false
  };
}

async function processQueue() {
  if (globalForQueue.isProcessingQueue) return;
  globalForQueue.isProcessingQueue = true;

  const runWorker = async () => {
    while (globalForQueue.queue && globalForQueue.queue.length > 0) {
      const courseId = globalForQueue.queue.shift();
      if (courseId === undefined) break;

      globalForQueue.activeWorkers = (globalForQueue.activeWorkers || 0) + 1;

      if (syncStatuses[courseId]) {
        syncStatuses[courseId].currentFile = 'Starting fetch...';
        syncStatuses[courseId].logs.push(`[${new Date().toLocaleTimeString()}] WORKER: Started processing course ${courseId}`);
      }

      try {
        await runCourseSync(courseId);
      } catch (err: unknown) {
        console.error(`Queue error for course ${courseId}:`, err);
        if (syncStatuses[courseId]) {
          syncStatuses[courseId].error = errorMessage(err) || 'Unknown error';
          syncStatuses[courseId].currentFile = 'Error';
          syncStatuses[courseId].isSyncing = false;
        }
      } finally {
        globalForQueue.activeWorkers = (globalForQueue.activeWorkers || 0) - 1;
      }
    }
  };

  try {
    const concurrency = globalForQueue.maxConcurrency || 20;
    const queueLength = globalForQueue.queue?.length || 0;
    const workers = Array.from({ length: Math.min(concurrency, queueLength) }, () => runWorker());
    await Promise.all(workers);
  } catch (error) {
    console.error('Queue processing encountered error:', error);
  } finally {
    globalForQueue.isProcessingQueue = false;
  }
}

export function queueCourseSyncs(courseIds: number[], accountId?: string): void {
  const aid = accountId || getActiveAccountId();
  for (const id of courseIds) {
    if (!globalForQueue.queue) globalForQueue.queue = [];
    if (!globalForQueue.queue.includes(id) && !syncStatuses[id]?.isSyncing) {
      globalForQueue.queue.push(id);

      syncStatuses[id] = {
        courseId: id,
        courseName: `Course #${id}`,
        progress: 0,
        totalFiles: 0,
        downloadedFiles: 0,
        currentFile: 'Queued...',
        isSyncing: false,
        logs: [`[Queue] Added course ${id} to download queue.`],
        error: null
      };
      updateCourseHistory(id, { status: 'syncing' }, aid || undefined);
    }
  }

  processQueue();
}

export function setQueueConcurrency(concurrency: number): void {
  globalForQueue.maxConcurrency = Math.max(1, Math.min(50, concurrency));
}
