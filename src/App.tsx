// 工数管理システム（Firestore）
//   （パラメータなし）        … プロジェクト一覧（要ログイン）
//   ?project=ID&view=admin   … 弊社管理ビュー（要ログイン・一覧へ戻る導線なし）
//   ?project=ID&view=client  … クライアント共有ビュー（ログイン不要・読み取り専用・共有用URL）
// ログインできるのは auth.ts / firestore.rules の許可リストのメンバーのみ。

import { useState } from 'react';
import { useProjectStore, type Viewer } from './store';
import { currentMonth, fmtMonth, shiftMonth, viewUrl } from './util';
import { Logo } from './components/Logo';
import { ProjectHome } from './components/ProjectHome';
import { AdminView } from './components/AdminView';
import { ClientView } from './components/ClientView';
import { LoginGate, UserBadge } from './components/LoginGate';
import { isOwner, useAuthUser } from './auth';

export default function App() {
  const params = new URLSearchParams(window.location.search);
  const projectId = params.get('project');
  const view: 'admin' | 'client' = params.get('view') === 'client' ? 'client' : 'admin';

  if (projectId && view === 'client') return <ProjectRoute projectId={projectId} mode="client" />;
  if (projectId) return <LoginGate><ProjectRoute projectId={projectId} mode="admin" /></LoginGate>;
  return <LoginGate><HomeRoute /></LoginGate>;
}

function HomeRoute() {
  return (
    <div className="app">
      <div className="topbar">
        <div className="left">
          <Logo />
          <div className="brand">
            工数管理<span>システム</span>
          </div>
        </div>
        <UserBadge />
      </div>
      <ProjectHome />
    </div>
  );
}

function ProjectRoute({ projectId, mode }: { projectId: string; mode: 'admin' | 'client' }) {
  const user = useAuthUser();
  // 管理ビューを開いている人（共有ビューでは null＝単価を一切取得しない）
  const viewer: Viewer | null =
    mode === 'admin' && user?.email ? { email: user.email.toLowerCase(), owner: isOwner(user) } : null;
  const api = useProjectStore(projectId, viewer);
  const [month, setMonth] = useState<string>(currentMonth());
  const name = api.store.projects[0]?.name ?? '';

  return (
    <div className="app">
      <div className="topbar">
        <div className="left">
          <Logo />
          <div className="crumb">
            <b>{name || (mode === 'client' ? '共有ビュー' : 'プロジェクト')}</b>
            {mode === 'client' && <span className="tagview"> ・共有ビュー</span>}
          </div>
        </div>
        <div className="rowwrap">
          <MonthNav month={month} setMonth={setMonth} />
          {mode === 'admin' && isOwner(user) && (
            <a className="btn sm" href={viewUrl(projectId, 'client')} target="_blank" rel="noreferrer">
              共有ビューを開く ↗
            </a>
          )}
          {mode === 'admin' && <UserBadge />}
        </div>
      </div>

      {api.error && (
        <div className="banner" style={{ background: '#fdeee9', borderColor: '#e6cfc7', color: '#c0392b' }}>{api.error}</div>
      )}
      {api.loading ? (
        <div className="card"><div className="empty">読み込み中…</div></div>
      ) : !api.exists ? (
        <div className="banner">このプロジェクトは見つかりませんでした。{mode === 'client' ? '共有URLをご確認ください。' : ''}</div>
      ) : mode === 'client' ? (
        <ClientView api={api} projectId={projectId} month={month} />
      ) : viewer ? (
        <AdminView api={api} projectId={projectId} month={month} viewer={viewer} />
      ) : null}
    </div>
  );
}

function MonthNav({ month, setMonth }: { month: string; setMonth: (fn: (m: string) => string) => void }) {
  return (
    <div className="monthnav">
      <button className="btn sm" onClick={() => setMonth((m) => shiftMonth(m, -1))}>
        ‹
      </button>
      <div className="m">{fmtMonth(month)}</div>
      <button className="btn sm" onClick={() => setMonth((m) => shiftMonth(m, 1))}>
        ›
      </button>
    </div>
  );
}
