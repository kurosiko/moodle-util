'use client';

import { useState, useEffect, useRef, useMemo } from 'react';

interface User {
  moodleUrl: string;
  fullname: string;
  username: string;
  sitename: string;
  userid: number;
}

interface AccountInfo {
  id: string;
  moodleUrl: string;
  fullname: string;
  username: string;
  sitename: string;
  userid: number;
}

interface Course {
  id: number;
  fullname: string;
  shortname: string;
  idnumber: string;
  summary: string;
  lastSynced: string | null;
  fileCount: number;
  status: 'none' | 'success' | 'failed' | 'syncing';
}

interface ArchiveStats {
  totalCourses: number;
  archivedCoursesCount: number;
  totalFilesCount: number;
  totalSizeBytes: number;
  archivePath: string;
}

interface SyncStatus {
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

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function LoginForm({
  isInline,
  loginError,
  isLoggingIn,
  moodleUrl,
  username,
  password,
  onMoodleUrlChange,
  onUsernameChange,
  onPasswordChange,
  onSubmit,
  onCancel,
}: {
  isInline?: boolean;
  loginError: string | null;
  isLoggingIn: boolean;
  moodleUrl: string;
  username: string;
  password: string;
  onMoodleUrlChange: (v: string) => void;
  onUsernameChange: (v: string) => void;
  onPasswordChange: (v: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onCancel?: () => void;
}) {
  return (
    <div className={isInline ? '' : 'login-card-container'}>
      <div className={isInline ? '' : 'login-card'}>
        {!isInline && (
          <>
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '1rem' }}>
              <div className="logo-icon" style={{ width: '40px', height: '40px' }}>M</div>
            </div>
            <h1 className="login-title">Moodle Archive</h1>
            <p className="login-subtitle">
              Enter your credentials to connect. We will use Moodle&apos;s Web Service to archive classes, links, and documents.
            </p>
          </>
        )}

        {loginError && (
          <div className="error-message">
            <span>⚠️</span>
            <span>{loginError}</span>
          </div>
        )}

        <form onSubmit={onSubmit}>
          <div className="form-group">
            <label className="form-label" htmlFor="moodle-url">Moodle Site URL</label>
            <input
              id="moodle-url"
              className="form-input"
              type="text"
              placeholder="https://moodle.your-university.edu"
              value={moodleUrl}
              onChange={(e) => onMoodleUrlChange(e.target.value)}
              required
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="moodle-user">Username</label>
            <input
              id="moodle-user"
              className="form-input"
              type="text"
              placeholder="e.g. student123"
              value={username}
              onChange={(e) => onUsernameChange(e.target.value)}
              required
            />
          </div>
          <div className="form-group" style={{ marginBottom: isInline ? '1rem' : '2rem' }}>
            <label className="form-label" htmlFor="moodle-pass">Password</label>
            <input
              id="moodle-pass"
              className="form-input"
              type="password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => onPasswordChange(e.target.value)}
              required
            />
          </div>

          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button className="btn btn-primary" type="submit" disabled={isLoggingIn} style={{ flex: isInline ? 1 : undefined }}>
              {isLoggingIn ? 'Connecting to Moodle...' : isInline ? 'Add Account' : 'Connect & Authorize'}
            </button>
            {isInline && onCancel && (
              <button className="btn btn-secondary" type="button" onClick={onCancel}>
                Cancel
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}

export default function Home() {
  // Authentication State
  const [isLoadingAuth, setIsLoadingAuth] = useState<boolean>(true);
  const [accounts, setAccounts] = useState<AccountInfo[]>([]);
  const [activeAccountId, setActiveAccountId] = useState<string | null>(null);

  // Login Form State
  const [moodleUrl, setMoodleUrl] = useState<string>('');
  const [username, setUsername] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState<boolean>(false);
  const [showAddAccount, setShowAddAccount] = useState<boolean>(false);

  // Dashboard Data State
  const [courses, setCourses] = useState<Course[]>([]);
  const [stats, setStats] = useState<ArchiveStats | null>(null);
  const [isLoadingCourses, setIsLoadingCourses] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Sync Progress State
  const [syncStatuses, setSyncStatuses] = useState<Record<number, SyncStatus>>({});
  const [selectedCourseLogsId, setSelectedCourseLogsId] = useState<number | null>(null);
  const [queueStatus, setQueueStatus] = useState<{ queue: number[]; activeWorkers: number; maxConcurrency: number; isProcessing: boolean } | null>(null);
  const [concurrency, setConcurrency] = useState<number>(20);

  const consoleLogRef = useRef<HTMLDivElement>(null);

  const user: User | null = useMemo(() => {
    if (!activeAccountId) return null;
    return accounts.find(a => a.id === activeAccountId) || null;
  }, [accounts, activeAccountId]);

  const isAuthenticated = accounts.length > 0;

  // 1. Initial Authentication Check
  useEffect(() => {
    async function checkAuth() {
      try {
        const res = await fetch('/api/auth');
        const data = await res.json();
        setAccounts(data.accounts || []);
        setActiveAccountId(data.activeAccountId || null);
        if (data.authenticated) {
          fetchCourses();
        }
      } catch (err) {
        console.error('Failed to check auth status:', err);
      } finally {
        setIsLoadingAuth(false);
      }
    }
    checkAuth();
  }, []);

  // 2. Poll Sync Statuses when courses are syncing
  useEffect(() => {
    let intervalId: NodeJS.Timeout | null = null;

    // Check if any course is currently syncing (locally or in status list)
    const isAnyCourseSyncing =
      courses.some(c => c.status === 'syncing') ||
      Object.values(syncStatuses).some(s => s.isSyncing);

    if (isAuthenticated && (isAnyCourseSyncing || selectedCourseLogsId !== null)) {
      // Poll every 500ms for real-time updates
      intervalId = setInterval(async () => {
        try {
          const res = await fetch('/api/archive/status');
          const data = await res.json();
          if (data.statuses) {
            setSyncStatuses(data.statuses);

            if (selectedCourseLogsId === null) {
              const activeSync = Object.values(data.statuses as Record<string, SyncStatus>).find((s) => s.isSyncing);
              if (activeSync) {
                setSelectedCourseLogsId(activeSync.courseId);
              }
            }
          }
          if (data.queueStatus) {
            setQueueStatus(data.queueStatus);
          } else if (data.queue !== undefined) {
            setQueueStatus({
              queue: data.queue,
              activeWorkers: data.activeWorkers || 0,
              maxConcurrency: data.maxConcurrency || 20,
              isProcessing: data.activeWorkers > 0
            });
          }

          fetchCourses(true);
        } catch (err) {
          console.error('Failed to poll sync status:', err);
        }
      }, 500);
    }

    return () => {
      if (intervalId) clearInterval(intervalId);
    };
  }, [isAuthenticated, courses, syncStatuses, selectedCourseLogsId]);

  // 3. Auto Scroll Console Logs to bottom
  useEffect(() => {
    if (consoleLogRef.current) {
      consoleLogRef.current.scrollTop = consoleLogRef.current.scrollHeight;
    }
  }, [syncStatuses, selectedCourseLogsId]);

  // Fetch Courses & Stats List
  async function fetchCourses(silent = false) {
    if (!silent) setIsLoadingCourses(true);
    try {
      const res = await fetch('/api/courses');
      if (res.ok) {
        const data = await res.json();
        setCourses(data.courses || []);
        setStats(data.stats || null);
      }
    } catch (err) {
      console.error('Failed to fetch courses:', err);
    } finally {
      if (!silent) setIsLoadingCourses(false);
    }
  }

  // Handle User Login (first or additional account)
  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoginError(null);
    setIsLoggingIn(true);

    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ moodleUrl, username, password }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Login failed.');
      }

      setMoodleUrl('');
      setUsername('');
      setPassword('');
      setShowAddAccount(false);

      const res2 = await fetch('/api/auth');
      const authData = await res2.json();
      setAccounts(authData.accounts || []);
      setActiveAccountId(authData.activeAccountId || null);
      fetchCourses();
    } catch (err: unknown) {
      setLoginError(errorMessage(err) || 'Login failed. Please verify site URL and credentials.');
    } finally {
      setIsLoggingIn(false);
    }
  }

  // Switch active account
  async function handleSwitchAccount(accountId: string) {
    try {
      const res = await fetch('/api/auth', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId }),
      });
      if (res.ok) {
        setActiveAccountId(accountId);
        fetchCourses();
      }
    } catch (err) {
      console.error('Switch account error:', err);
    }
  }

  // Remove an account
  async function handleRemoveAccount(accountId: string) {
    if (!confirm('Remove this account? The account will be logged out and removed.')) return;
    try {
      const res = await fetch(`/api/auth?accountId=${encodeURIComponent(accountId)}`, { method: 'DELETE' });
      if (res.ok) {
        const data = await res.json();
        setAccounts(data.accounts || []);
        setActiveAccountId(data.activeAccountId || null);
        if (data.accounts.length === 0) {
          setCourses([]);
          setStats(null);
          setSyncStatuses({});
          setSelectedCourseLogsId(null);
        } else {
          fetchCourses();
        }
      }
    } catch (err) {
      console.error('Remove account error:', err);
    }
  }

  // Trigger archive for a single course
  async function handleSyncCourse(courseId: number) {
    setSelectedCourseLogsId(courseId);
    // Optimistic status update
    setCourses(prev =>
      prev.map(c => c.id === courseId ? { ...c, status: 'syncing' } : c)
    );

    try {
      const res = await fetch('/api/archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ courseId }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to trigger sync');
      }

      // Instantly poll status to fetch initial logs
      const statusRes = await fetch('/api/archive/status');
      const statusData = await statusRes.json();
      if (statusData.statuses) {
        setSyncStatuses(statusData.statuses);
      }
    } catch (err: unknown) {
      alert(`Error triggering sync: ${errorMessage(err)}`);
      fetchCourses();
    }
  }

  // Trigger archive for all courses
  async function handleSyncAll() {
    if (!confirm(`Are you sure you want to download/archive all ${courses.length} courses with ${concurrency} parallel workers?`)) return;

    // Set all to syncing optimistically
    setCourses(prev => prev.map(c => ({ ...c, status: 'syncing' })));

    try {
      const res = await fetch('/api/archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ all: true, concurrency }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to trigger sync for all courses.');
      }

      // Find the first course and select it for logs
      if (courses.length > 0) {
        setSelectedCourseLogsId(courses[0].id);
      }

      // Instantly poll status
      const statusRes = await fetch('/api/archive/status');
      const statusData = await statusRes.json();
      if (statusData.statuses) {
        setSyncStatuses(statusData.statuses);
      }
      if (statusData.queueStatus) {
        setQueueStatus(statusData.queueStatus);
      } else if (statusData.queue !== undefined) {
        setQueueStatus({
          queue: statusData.queue,
          activeWorkers: statusData.activeWorkers || 0,
          maxConcurrency: statusData.maxConcurrency || concurrency,
          isProcessing: (statusData.activeWorkers || 0) > 0
        });
      }
    } catch (err: unknown) {
      alert(`Error: ${errorMessage(err)}`);
      fetchCourses();
    }
  }

  function formatBytes(bytes: number) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }

  // Filter courses by search input
  const filteredCourses = courses.filter(course =>
    course.fullname.toLowerCase().includes(searchQuery.toLowerCase()) ||
    course.shortname.toLowerCase().includes(searchQuery.toLowerCase())
  );

  // Render Login Screen if not authenticated
  if (isLoadingAuth) {
    return (
      <div className="app-container" style={{ justifyContent: 'center', alignItems: 'center', minHeight: '100vh' }}>
        <div className="logo-icon" style={{ width: '48px', height: '48px', fontSize: '1.5rem', marginBottom: '1rem' }}>M</div>
        <p style={{ color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)', fontSize: '0.9rem' }}>Loading application context...</p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="app-container">
        <LoginForm
          loginError={loginError}
          isLoggingIn={isLoggingIn}
          moodleUrl={moodleUrl}
          username={username}
          password={password}
          onMoodleUrlChange={setMoodleUrl}
          onUsernameChange={setUsername}
          onPasswordChange={setPassword}
          onSubmit={handleLogin}
        />
      </div>
    );
  }

  // Render Dashboard if authenticated
  const activeSyncInfo = selectedCourseLogsId ? syncStatuses[selectedCourseLogsId] : null;

  return (
    <div className="app-container">
      <header className="header">
        <div className="header-content">
          <div className="logo-section">
            <div className="logo-icon">M</div>
            <span className="logo-text">Moodle Archive</span>
          </div>

          {accounts.length > 0 && (
            <div className="user-profile">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <select
                  className="form-input"
                  style={{ padding: '0.35rem 0.6rem', fontSize: '0.8rem', maxWidth: '220px' }}
                  value={activeAccountId || ''}
                  onChange={(e) => handleSwitchAccount(e.target.value)}
                >
                  {accounts.map(a => (
                    <option key={a.id} value={a.id}>
                      {a.fullname.length > 20 ? a.fullname.substring(0, 20) + '…' : a.fullname} @ {a.sitename.length > 15 ? a.sitename.substring(0, 15) + '…' : a.sitename}
                    </option>
                  ))}
                </select>
                <button
                  className="btn btn-secondary"
                  style={{ padding: '0.35rem 0.6rem', fontSize: '0.75rem', whiteSpace: 'nowrap' }}
                  onClick={() => { setShowAddAccount(true); setLoginError(null); }}
                  title="Add another Moodle account"
                >
                  + Add Account
                </button>
              </div>

              {user && (
                <>
                  <div className="user-avatar">
                    {user.fullname.charAt(0).toUpperCase()}
                  </div>
                  <div className="user-info">
                    <span className="user-name">{user.fullname}</span>
                    <span className="user-site">{user.moodleUrl.replace(/^https?:\/\//i, '')}</span>
                  </div>
                  <button className="logout-btn" onClick={() => handleRemoveAccount(activeAccountId!)} title="Remove account">
                    Remove
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </header>

      {showAddAccount && (
        <div style={{ borderBottom: '1px solid var(--border-color)', background: 'var(--bg-secondary)' }}>
          <div className="main-content" style={{ paddingTop: '1.5rem', paddingBottom: '1.5rem' }}>
            <div style={{ maxWidth: '480px', margin: '0 auto' }}>
              <h3 style={{ marginBottom: '1rem', fontSize: '1rem' }}>Add Another Moodle Account</h3>
              <LoginForm
                isInline
                loginError={loginError}
                isLoggingIn={isLoggingIn}
                moodleUrl={moodleUrl}
                username={username}
                password={password}
                onMoodleUrlChange={setMoodleUrl}
                onUsernameChange={setUsername}
                onPasswordChange={setPassword}
                onSubmit={handleLogin}
                onCancel={() => { setShowAddAccount(false); setLoginError(null); }}
              />
            </div>
          </div>
        </div>
      )}

      <main className="main-content">
        {/* Global Statistics Panel */}
        {stats && (
          <div className="stats-row">
            <div className="stat-card">
              <span className="stat-label">Total Courses</span>
              <span className="stat-value">{stats.totalCourses}</span>
              <span className="stat-subtext">Active enrollments</span>
            </div>
            <div className="stat-card">
              <span className="stat-label">Archived Courses</span>
              <span className="stat-value">{stats.archivedCoursesCount} / {stats.totalCourses}</span>
              <span className="stat-subtext">Fully downloaded</span>
            </div>
            <div className="stat-card">
              <span className="stat-label">Archived Files</span>
              <span className="stat-value">{stats.totalFilesCount}</span>
              <span className="stat-subtext">Stored locally</span>
            </div>
            <div className="stat-card">
              <span className="stat-label">Storage Used</span>
              <span className="stat-value">{formatBytes(stats.totalSizeBytes)}</span>
              <span className="stat-subtext">Local disk footprint</span>
            </div>
          </div>
        )}

        <div className="dashboard-grid">
          {/* Left Panel: Course Grid */}
          <div>
            <div className="course-section-header">
              <h2 className="section-title">My Courses</h2>
              <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                <input
                  type="text"
                  placeholder="Filter courses..."
                  className="form-input"
                  style={{ width: '220px', padding: '0.5rem 0.75rem', fontSize: '0.85rem' }}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                <button className="btn btn-primary" style={{ padding: '0.5rem 1rem', fontSize: '0.85rem' }} onClick={handleSyncAll}>
                  🗄️ Archive All
                </button>
              </div>
            </div>

            {isLoadingCourses && courses.length === 0 ? (
              <p style={{ color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)', fontSize: '0.9rem' }}>Fetching courses from Moodle API...</p>
            ) : filteredCourses.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '3rem', border: '1px dashed var(--border-color)', borderRadius: 'var(--radius-md)' }}>
                <p style={{ color: 'var(--text-secondary)' }}>No courses found matching &quot;{searchQuery}&quot;</p>
              </div>
            ) : (
              <div className="courses-grid">
                {filteredCourses.map(course => {
                  const isSyncing = syncStatuses[course.id]?.isSyncing || course.status === 'syncing';
                  const syncProgress = syncStatuses[course.id]?.progress || 0;
                  const currentFile = syncStatuses[course.id]?.currentFile || '';
                  const status = syncStatuses[course.id] ? (syncStatuses[course.id].error ? 'failed' : (isSyncing ? 'syncing' : 'success')) : course.status;

                  return (
                    <div key={course.id} className={`course-card ${isSyncing ? 'syncing' : ''}`}>
                      <div className="course-info">
                        <span className="course-code">{course.shortname}</span>
                        <h3 className="course-name" title={course.fullname}>{course.fullname}</h3>

                        <div className="course-archive-status">
                          <span className={`status-dot ${status === 'success' ? 'active' : (isSyncing ? 'syncing' : '')}`} style={{
                            backgroundColor: status === 'success' ? 'var(--color-success)' : (isSyncing ? 'var(--color-primary)' : (status === 'failed' ? 'var(--color-error)' : 'var(--text-muted)'))
                          }}></span>
                          <span>
                            {status === 'success' ? `Archived (${course.fileCount} items)` :
                             isSyncing ? `Syncing (${syncProgress}%)` :
                             status === 'failed' ? 'Sync Failed' : 'Not Archived'}
                          </span>
                        </div>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                        {isSyncing && (
                          <div style={{ width: '100%' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', marginBottom: '0.25rem', color: 'var(--text-secondary)' }}>
                              <span style={{ textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap', maxWidth: '80%' }}>
                                {currentFile || 'Sync queueing...'}
                              </span>
                              <span>{syncProgress}%</span>
                            </div>
                            <div className="progress-track">
                              <div className="progress-fill" style={{ width: `${syncProgress}%` }}></div>
                            </div>
                          </div>
                        )}

                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          <button
                            className="btn btn-secondary"
                            style={{ flex: 1, padding: '0.4rem 0.75rem', fontSize: '0.8rem' }}
                            onClick={() => setSelectedCourseLogsId(course.id)}
                          >
                            Console Logs
                          </button>
                          <button
                            className="btn btn-primary"
                            style={{ flex: 1, padding: '0.4rem 0.75rem', fontSize: '0.8rem' }}
                            disabled={isSyncing}
                            onClick={() => handleSyncCourse(course.id)}
                          >
                            {status === 'success' ? 'Re-Sync' : 'Archive'}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Panel: Console & Details */}
          <div className="sidebar-panel">
            <div className="panel-card">
              <h3 className="panel-title">Archive Storage Path</h3>
              <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.5rem', lineHeight: '1.4' }}>
                All course structure files, documents, page details, and web links are backed up directly to this folder on your machine:
              </p>
              <div className="archive-path-info">
                <span>{stats?.archivePath || '~/moodle-util/archive'}</span>
              </div>
            </div>

            <div className="panel-card">
              <h3 className="panel-title">Parallel Sync Queue</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                  <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', minWidth: '80px' }}>Workers:</label>
                  <input
                    type="number"
                    className="form-input"
                    style={{ width: '70px', padding: '0.4rem 0.75rem', fontSize: '0.85rem' }}
                    value={concurrency}
                    onChange={(e) => setConcurrency(Math.max(1, Math.min(50, Number(e.target.value))))}
                    min={1}
                    max={50}
                  />
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>parallel courses</span>
                </div>
                {queueStatus && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', fontSize: '0.8rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--text-secondary)' }}>Active Workers</span>
                      <span style={{ fontFamily: 'var(--font-mono)', fontWeight: '600', color: queueStatus.activeWorkers > 0 ? 'var(--color-primary)' : 'var(--text-muted)' }}>
                        {queueStatus.activeWorkers} / {queueStatus.maxConcurrency}
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--text-secondary)' }}>Queued</span>
                      <span style={{ fontFamily: 'var(--font-mono)', fontWeight: '600' }}>
                        {queueStatus.queue.length}
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--text-secondary)' }}>Processing</span>
                      <span style={{ fontFamily: 'var(--font-mono)', fontWeight: '600', color: queueStatus.isProcessing ? 'var(--color-success)' : 'var(--text-muted)' }}>
                        {queueStatus.isProcessing ? 'Yes' : 'No'}
                      </span>
                    </div>
                    {queueStatus.queue.length > 0 && (
                      <details style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                        <summary>Queued Course IDs</summary>
                        <pre style={{ marginTop: '0.5rem', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                          {queueStatus.queue.join(', ')}
                        </pre>
                      </details>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="panel-card" style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
              <h3 className="panel-title">
                <span>Console Output</span>
                {activeSyncInfo && (
                  <span style={{ fontSize: '0.75rem', fontFamily: 'var(--font-mono)', color: 'var(--color-primary)' }}>
                    {activeSyncInfo.progress}% Complete
                  </span>
                )}
              </h3>

              <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.75rem' }}>
                <select
                  className="form-input"
                  style={{ flex: 1, padding: '0.4rem 0.75rem', fontSize: '0.8rem' }}
                  value={selectedCourseLogsId || ''}
                  onChange={(e) => setSelectedCourseLogsId(e.target.value ? Number(e.target.value) : null)}
                >
                  <option value="">-- Select course console --</option>
                  {courses.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.shortname} - {c.fullname.substring(0, 30)}...
                    </option>
                  ))}
                </select>
              </div>

              <div className="console-log" ref={consoleLogRef}>
                {activeSyncInfo ? (
                  <>
                    <div className="log-line info">[System] Connected to console output for &quot;{activeSyncInfo.courseName}&quot;</div>
                    {activeSyncInfo.logs.length === 0 ? (
                      <div className="log-line info">[System] Waiting for initial logs...</div>
                    ) : (
                      activeSyncInfo.logs.map((log, index) => {
                        let logClass = 'info';
                        if (log.includes('SUCCESS:')) logClass = 'success';
                        else if (log.includes('WARN:')) logClass = 'warn';
                        else if (log.includes('ERROR:')) logClass = 'error';
                        else if (log.includes('DOWNLOAD:')) logClass = 'download';

                        return (
                          <div key={index} className={`log-line ${logClass}`}>
                            {log}
                          </div>
                        );
                      })
                    )}
                  </>
                ) : (
                  <div className="log-line info" style={{ margin: 'auto', textAlign: 'center', opacity: 0.5 }}>
                    ◀ SELECT A COURSE OR PRESS &quot;ARCHIVE&quot; TO ATTACH SHELL CONSOLE
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
