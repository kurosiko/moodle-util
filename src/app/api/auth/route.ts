import { NextResponse } from 'next/server';
import { fetchToken, queryMoodle } from '@/lib/moodle';
import { getAccounts, addAccount, removeAccount, setActiveAccount, getConfig, getActiveAccountId } from '@/lib/store';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// GET: Check auth status and return all accounts
export async function GET() {
  const accounts = getAccounts();
  const activeId = getActiveAccountId();
  const active = getConfig();

  return NextResponse.json({
    authenticated: accounts.length > 0,
    activeAccountId: activeId,
    accounts: accounts.map(a => ({
      id: a.id,
      moodleUrl: a.moodleUrl,
      fullname: a.fullname,
      username: a.username,
      sitename: a.sitename,
      userid: a.userid
    })),
    user: active ? {
      moodleUrl: active.moodleUrl,
      fullname: active.fullname,
      username: active.username,
      sitename: active.sitename,
      userid: active.userid
    } : null
  });
}

// POST: Add a new account (login)
export async function POST(request: Request) {
  try {
    const { moodleUrl, username, password } = await request.json();

    if (!moodleUrl || !username || !password) {
      return NextResponse.json(
        { error: 'Moodle URL, Username, and Password are required.' },
        { status: 400 }
      );
    }

    const token = await fetchToken(moodleUrl, username, password);
    const siteInfo = await queryMoodle(moodleUrl, token, 'core_webservice_get_site_info') as {
      userid?: number;
      fullname?: string;
      username?: string;
      sitename?: string;
    };

    if (!siteInfo || !siteInfo.userid) {
      return NextResponse.json(
        { error: 'Failed to retrieve site information. Web Service might be restricted.' },
        { status: 400 }
      );
    }

    const account = addAccount({
      moodleUrl,
      token,
      userid: siteInfo.userid,
      fullname: siteInfo.fullname || siteInfo.username || username,
      username,
      sitename: siteInfo.sitename || 'Moodle'
    });

    return NextResponse.json({
      success: true,
      user: {
        id: account.id,
        moodleUrl: account.moodleUrl,
        fullname: account.fullname,
        username: account.username,
        sitename: account.sitename,
        userid: account.userid
      }
    });

  } catch (error: unknown) {
    console.error('Auth API Error:', error);
    return NextResponse.json(
      { error: errorMessage(error) || 'Authentication failed. Please verify your details.' },
      { status: 500 }
    );
  }
}

// PATCH: Switch active account
export async function PATCH(request: Request) {
  try {
    const { accountId } = await request.json();
    if (!accountId) {
      return NextResponse.json({ error: 'accountId is required.' }, { status: 400 });
    }
    setActiveAccount(accountId);
    return NextResponse.json({ success: true, activeAccountId: accountId });
  } catch (error: unknown) {
    return NextResponse.json({ error: errorMessage(error) || 'Failed to switch account.' }, { status: 500 });
  }
}

// DELETE: Remove an account (or active account if no id specified)
export async function DELETE(request: Request) {
  try {
    const url = new URL(request.url);
    const accountId = url.searchParams.get('accountId') || getActiveAccountId();
    if (accountId) {
      removeAccount(accountId);
    }
    const remaining = getAccounts();
    return NextResponse.json({
      success: true,
      accounts: remaining.map(a => ({
        id: a.id,
        moodleUrl: a.moodleUrl,
        fullname: a.fullname,
        username: a.username,
        sitename: a.sitename,
        userid: a.userid
      })),
      activeAccountId: remaining.length > 0 ? remaining[0].id : null
    });
  } catch (error: unknown) {
    return NextResponse.json(
      { error: errorMessage(error) || 'Failed to remove account.' },
      { status: 500 }
    );
  }
}
