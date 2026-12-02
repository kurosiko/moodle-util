import fs from 'fs';
import path from 'path';

const DATA_DIR = path.join(process.cwd(), 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const HISTORY_PATH = path.join(DATA_DIR, 'history.json');

export interface MoodleConfig {
  id: string;
  moodleUrl: string;
  token: string;
  userid: number;
  fullname: string;
  username: string;
  sitename: string;
}

export interface CourseHistory {
  courseId: number;
  lastSynced: string | null;
  fileCount: number;
  status: 'none' | 'success' | 'failed' | 'syncing';
}

export interface ArchiveHistory {
  courses: Record<number, CourseHistory>;
  downloadedFileUrls: string[];
}

export interface AccountsConfig {
  activeAccountId: string | null;
  accounts: MoodleConfig[];
}

type ArchiveHistories = Record<string, ArchiveHistory>;

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function generateAccountId(config: { username: string; moodleUrl: string }): string {
  try {
    const hostname = new URL(config.moodleUrl).hostname;
    return `${config.username}@${hostname}`;
  } catch {
    return `${config.username}@${config.moodleUrl.replace(/^https?:\/\//, '')}`;
  }
}

function getAccountsConfig(): AccountsConfig {
  try {
    ensureDataDir();
    if (!fs.existsSync(CONFIG_PATH)) {
      return { activeAccountId: null, accounts: [] };
    }
    const data = fs.readFileSync(CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(data);
    if (Array.isArray(parsed.accounts)) {
      return parsed as AccountsConfig;
    }
    // Migrate from old single-account format
    if (parsed.moodleUrl && parsed.token) {
      const id = generateAccountId(parsed);
      const migrated: AccountsConfig = {
        activeAccountId: id,
        accounts: [{
          id,
          moodleUrl: parsed.moodleUrl,
          token: parsed.token,
          userid: parsed.userid,
          fullname: parsed.fullname,
          username: parsed.username,
          sitename: parsed.sitename
        }]
      };
      saveAccountsConfig(migrated);
      return migrated;
    }
    return { activeAccountId: null, accounts: [] };
  } catch {
    return { activeAccountId: null, accounts: [] };
  }
}

function saveAccountsConfig(config: AccountsConfig): void {
  try {
    ensureDataDir();
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf8');
  } catch (error) {
    console.error('Failed to save accounts config:', error);
  }
}

export function getConfig(): MoodleConfig | null {
  const cfg = getAccountsConfig();
  if (!cfg.activeAccountId) return null;
  return cfg.accounts.find(a => a.id === cfg.activeAccountId) || null;
}

export function getAccounts(): MoodleConfig[] {
  return getAccountsConfig().accounts;
}

export function getActiveAccountId(): string | null {
  return getAccountsConfig().activeAccountId;
}

export function addAccount(config: Omit<MoodleConfig, 'id'>): MoodleConfig {
  const cfg = getAccountsConfig();
  const id = generateAccountId(config);
  const existing = cfg.accounts.find(a => a.id === id);
  if (existing) {
    Object.assign(existing, config);
    cfg.activeAccountId = id;
    saveAccountsConfig(cfg);
    return existing;
  }
  const newAccount: MoodleConfig = { id, ...config };
  cfg.accounts.push(newAccount);
  cfg.activeAccountId = id;
  saveAccountsConfig(cfg);
  return newAccount;
}

export function removeAccount(accountId: string): void {
  const cfg = getAccountsConfig();
  cfg.accounts = cfg.accounts.filter(a => a.id !== accountId);
  if (cfg.activeAccountId === accountId) {
    cfg.activeAccountId = cfg.accounts.length > 0 ? cfg.accounts[0].id : null;
  }
  saveAccountsConfig(cfg);
}

export function setActiveAccount(accountId: string): void {
  const cfg = getAccountsConfig();
  if (cfg.accounts.some(a => a.id === accountId)) {
    cfg.activeAccountId = accountId;
    saveAccountsConfig(cfg);
  }
}

function getHistories(): ArchiveHistories {
  try {
    ensureDataDir();
    if (!fs.existsSync(HISTORY_PATH)) {
      return {};
    }
    const data = fs.readFileSync(HISTORY_PATH, 'utf8');
    return JSON.parse(data);
  } catch {
    return {};
  }
}

function saveHistories(histories: ArchiveHistories): void {
  try {
    ensureDataDir();
    fs.writeFileSync(HISTORY_PATH, JSON.stringify(histories, null, 2), 'utf8');
  } catch (error) {
    console.error('Failed to save archive histories:', error);
  }
}

export function getHistory(accountId?: string): ArchiveHistory {
  const histories = getHistories();
  if (accountId) {
    return histories[accountId] || { courses: {}, downloadedFileUrls: [] };
  }
  const activeId = getActiveAccountId();
  if (activeId && histories[activeId]) {
    return histories[activeId];
  }
  return { courses: {}, downloadedFileUrls: [] };
}

export function updateCourseHistory(
  courseId: number,
  update: Partial<CourseHistory>,
  accountId?: string
): void {
  const aid = accountId || getActiveAccountId();
  if (!aid) return;
  const histories = getHistories();
  const history = histories[aid] || { courses: {}, downloadedFileUrls: [] };
  const existing = history.courses[courseId] || {
    courseId,
    lastSynced: null,
    fileCount: 0,
    status: 'none'
  };
  history.courses[courseId] = { ...existing, ...update };
  histories[aid] = history;
  saveHistories(histories);
}

export function addDownloadedFile(fileUrl: string, accountId?: string): void {
  const aid = accountId || getActiveAccountId();
  if (!aid) return;
  const histories = getHistories();
  const history = histories[aid] || { courses: {}, downloadedFileUrls: [] };
  if (!history.downloadedFileUrls.includes(fileUrl)) {
    history.downloadedFileUrls.push(fileUrl);
    histories[aid] = history;
    saveHistories(histories);
  }
}

export function isFileDownloaded(fileUrl: string, accountId?: string): boolean {
  const aid = accountId || getActiveAccountId();
  if (!aid) return false;
  const histories = getHistories();
  const history = histories[aid];
  if (!history) return false;
  return history.downloadedFileUrls.includes(fileUrl);
}
