# Moodle Util

A web application that connects to your university's Moodle LMS and archives course materials (files, links, page contents) to your local machine.

## Prerequisites

- [mise](https://mise.jdx.dev/) to install the Node.js and Bun versions in `mise.lock`
- A Moodle account with **Web Service access** enabled (your Moodle administrator must allow the `moodle_mobile_app` service)

## Getting Started

```sh
mise install
mise exec -- bun install --frozen-lockfile
mise exec -- bun run dev --hostname 127.0.0.1
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000) in your browser.

Run the lint and production build checks with:

```sh
mise exec -- bun run lint
mise exec -- bun run build
```

To prepare the optional R environment, install R and run `mise run setup-r`.

## Usage

1. Open the app in your browser
2. Enter your Moodle site URL (e.g. `https://moodle.your-university.edu`)
3. Enter your username and password
4. Click **Connect & Authorize**
5. Once logged in, your enrolled courses will be displayed
6. Click **Archive** on any course to download its files and materials, or **Archive All** to archive every course

Archived files are saved to the `archive/` directory, organized by course and section.

## CLI Tools

```bash
# Archive all courses from the terminal
mise exec -- bun sync-all-courses.ts

# Archive the first course returned by Moodle
mise exec -- bun sync-course.ts
```

These scripts reuse the credentials saved by the web UI.

## How It Works

The app uses Moodle's **Web Services REST API**:
1. Authenticates via `login/token.php` with the `moodle_mobile_app` service
2. Fetches enrolled courses via `core_enrol_get_users_courses`
3. Retrieves course structure (sections, modules) via `core_course_get_contents`
4. Downloads all file resources, creates `.url` shortcut files for links, and saves HTML page contents

## Project Structure

```
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── auth/       # Authentication (login/logout)
│   │   │   ├── courses/    # Course listing
│   │   │   └── archive/    # Sync triggers & status
│   │   ├── layout.tsx
│   │   ├── page.tsx        # Main UI
│   │   └── globals.css
│   └── lib/
│       ├── moodle.ts       # Moodle API client
│       └── store.ts        # Local config/history persistence
├── data/                   # Local credentials & sync history (git-ignored)
├── archive/                # Downloaded course files (git-ignored)
├── sync-all-courses.ts     # CLI: archive all courses
└── sync-course.ts          # CLI: archive one course
```

## Security

- The app stores your account details and Moodle access token in `data/config.json` (git-ignored)
- Logging out removes the stored credentials
- Keep the app bound to localhost. The local API uses the active Moodle account.
- Keep `data/` and `archive/` out of version control

## Notes

- Moodle's `moodle_mobile_app` Web Service must be enabled on your server
- Some Moodle instances restrict token generation — contact your administrator if login fails
- Large courses with many files may take a while to archive
