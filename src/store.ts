// 工数管理 — Firestore 共有ストア
// データモデル：
//   projects/{id} = { name, createdAt, workTypes[], entries[], plans[] }  … 共有ビュー（ログインなし）でも読める
//   rates/{id}/byType/{workTypeId} = { rate, assignee }                     … 作業種ごとの単価
// 単価を projects に入れると共有URLから読めてしまうため、別に分けている。
// 単価はオーナーと、その作業種の担当者本人だけが読める（他のメンバーの単価は読めない）。設定はオーナーだけ。

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  where,
} from 'firebase/firestore';
import { db } from './firebase';
import { uid } from './util';
import type { PlannedWork, Project, TimeEntry, WorkKind, WorkType } from './types';

/** Firebaseエラーを日本語メッセージに */
function fbErr(e: unknown): string {
  const code = (e as { code?: string })?.code ?? '';
  if (code.includes('permission-denied'))
    return 'Firestore のルールで拒否されました。コンソールの Firestore「ルール」を公開（設定）してください。';
  if (code.includes('unavailable') || code.includes('network'))
    return '通信に失敗しました。ネットワーク環境をご確認ください。';
  return 'エラー: ' + ((e as Error)?.message ?? String(e));
}

/* ============ プロジェクト一覧 ============ */

function defaultWorkTypes(projectId: string): WorkType[] {
  return [
    { id: uid(), projectId, name: 'デザイナー（鈴木）', kind: 'design', fixed: true, assignee: 'suzuki@growup-do.com' },
    { id: uid(), projectId, name: 'デザイナー（筒井）', kind: 'design', costed: true, fixed: true, assignee: 'tsutsui@macskaweb.com' },
    { id: uid(), projectId, name: 'コーディング作業（難易度A）', kind: 'coding', fixed: true, assignee: 'iiken0126@gmail.com' },
    { id: uid(), projectId, name: 'コーディング作業（難易度B）', kind: 'coding', fixed: true, assignee: 'iiken0126@gmail.com' },
  ];
}

export interface ProjectListApi {
  projects: Project[];
  loading: boolean;
  error: string;
  createProject: (name: string) => Promise<string>;
  deleteProject: (id: string) => Promise<void>;
}

export function useProjectList(enabled: boolean, owner: boolean): ProjectListApi {
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!enabled) return;
    const unsub = onSnapshot(
      query(collection(db, 'projects')),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, name: d.data().name as string, createdAt: d.data().createdAt as number }))
          .sort((a, b) => a.createdAt - b.createdAt);
        setProjects(list);
        setLoading(false);
        setError('');
      },
      (err) => {
        setError(fbErr(err));
        setLoading(false);
      },
    );
    return unsub;
  }, [enabled]);

  const createProject = useCallback(async (name: string) => {
    const id = uid();
    try {
      await setDoc(doc(db, 'projects', id), {
        name: name.trim() || '無題プロジェクト',
        createdAt: Date.now(),
        workTypes: defaultWorkTypes(id),
        entries: [],
        plans: [],
      });
      setError('');
    } catch (e) {
      setError(fbErr(e));
      throw e;
    }
    return id;
  }, []);

  const deleteProject = useCallback(async (id: string) => {
    try {
      await deleteDoc(doc(db, 'projects', id));
      if (owner) {
        // 単価（サブコレクション）は親を消しても残るため、個別に消す
        const rs = await getDocs(collection(db, 'rates', id, 'byType')).catch(() => null);
        await Promise.all((rs?.docs ?? []).map((d) => deleteDoc(d.ref).catch(() => undefined)));
        await deleteDoc(doc(db, 'rates', id)).catch(() => undefined);
      }
    } catch (e) {
      setError(fbErr(e));
    }
  }, [owner]);

  return { projects, loading, error, createProject, deleteProject };
}

/* ============ 単一プロジェクト（リアルタイム同期＋アクション） ============ */

interface ProjectDoc {
  name: string;
  createdAt: number;
  workTypes: WorkType[];
  entries: TimeEntry[];
  plans: PlannedWork[];
}

/** 画面（Admin/Client）が使うプロジェクト単位のAPI。store は当該プロジェクトのみを含む。 */
export interface StoreApi {
  store: { projects: Project[]; workTypes: WorkType[]; entries: TimeEntry[]; plans: PlannedWork[] };
  loading: boolean;
  exists: boolean;
  error: string;
  /** 作業種ID→単価。オーナーは全件、他のメンバーは自分が担当の作業種だけ。共有ビューでは空 */
  rates: Record<string, number>;
  addWorkType: (projectId: string, name: string, kind: WorkKind, costed: boolean, assignee: string) => void;
  setRate: (workTypeId: string, rate: number) => void;
  deleteWorkType: (id: string) => void;
  startTimer: (projectId: string, workTypeId: string) => void;
  stopTimer: (entryId: string) => void;
  updateEntry: (entryId: string, patch: Partial<Pick<TimeEntry, 'start' | 'end'>>) => void;
  addManualEntry: (projectId: string, workTypeId: string, start: number, end: number) => void;
  deleteEntry: (entryId: string) => void;
  addPlan: (projectId: string, month: string, title: string, workTypeId: string | null) => void;
  togglePlan: (id: string) => void;
  deletePlan: (id: string) => void;
  hasMeasurements: (workTypeId: string) => boolean;
}

/** 管理ビューを開いている人。共有ビューでは null */
export interface Viewer {
  email: string;
  owner: boolean;
}

export function useProjectStore(projectId: string, viewer: Viewer | null = null): StoreApi {
  const [data, setData] = useState<ProjectDoc | null>(null);
  const [rates, setRates] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [exists, setExists] = useState(true);
  const [error, setError] = useState('');
  const dataRef = useRef<ProjectDoc | null>(null);
  dataRef.current = data;

  useEffect(() => {
    setLoading(true);
    const ref = doc(db, 'projects', projectId);
    const unsub = onSnapshot(
      ref,
      (snap) => {
        if (snap.exists()) {
          const d = snap.data() as Partial<ProjectDoc>;
          setData({
            name: d.name ?? '',
            createdAt: d.createdAt ?? Date.now(),
            workTypes: d.workTypes ?? [],
            entries: d.entries ?? [],
            plans: d.plans ?? [],
          });
          setExists(true);
        } else {
          setData(null);
          setExists(false);
        }
        setLoading(false);
        setError('');
      },
      (err) => {
        setError(fbErr(err));
        setLoading(false);
      },
    );
    return unsub;
  }, [projectId]);

  // 単価：オーナーは全件、他のメンバーは自分が担当の作業種だけを購読する（ルールでもそれ以外は読めない）
  const vEmail = viewer?.email ?? '';
  const vOwner = !!viewer?.owner;
  useEffect(() => {
    setRates({});
    if (!vEmail) return;
    const col = collection(db, 'rates', projectId, 'byType');
    return onSnapshot(
      vOwner ? col : query(col, where('assignee', '==', vEmail)),
      (snap) => {
        const m: Record<string, number> = {};
        snap.docs.forEach((d) => {
          const r = d.data().rate;
          if (typeof r === 'number') m[d.id] = r;
        });
        setRates(m);
      },
      (err) => setError(fbErr(err)),
    );
  }, [projectId, vEmail, vOwner]);

  // すべての書き込みはトランザクションで行う。
  // サーバー上の最新データを読んでから変更を適用するため、複数人が同時に操作しても
  // 「後の書き込みが先の書き込みを丸ごと上書きして記録が消える」（Lost Update）が起きない。
  // 競合時は Firestore が自動リトライする。ガード判定（二重開始・単価確定済み等）も最新データ側で行う。
  const mutate = useCallback(
    (fn: (d: ProjectDoc) => Partial<ProjectDoc> | null) => {
      const ref = doc(db, 'projects', projectId);
      runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists()) return; // プロジェクトが削除済みなら何もしない
        const raw = snap.data() as Partial<ProjectDoc>;
        const d: ProjectDoc = {
          name: raw.name ?? '',
          createdAt: raw.createdAt ?? Date.now(),
          workTypes: raw.workTypes ?? [],
          entries: raw.entries ?? [],
          plans: raw.plans ?? [],
        };
        const fields = fn(d);
        if (fields) tx.update(ref, fields as Record<string, unknown>);
      }).catch((e) => setError(fbErr(e)));
    },
    [projectId],
  );

  const addWorkType = useCallback((_pid: string, name: string, kind: WorkKind, costed: boolean, assignee: string) => {
    if (!name.trim()) return;
    const w: WorkType = { id: uid(), projectId, name: name.trim(), kind, assignee };
    if (kind === 'design' && costed) w.costed = true;
    mutate((d) => ({ workTypes: [...d.workTypes, w] }));
  }, [projectId, mutate]);

  // 単価は一度設定したら変更不可（ルールでも更新を拒否している）。担当者を一緒に保存し、本人だけ読めるようにする
  const setRate = useCallback((workTypeId: string, rate: number) => {
    const ref = doc(db, 'rates', projectId, 'byType', workTypeId);
    const assignee = dataRef.current?.workTypes.find((w) => w.id === workTypeId)?.assignee ?? '';
    runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists()) return;
      tx.set(ref, { rate, assignee });
    }).catch((e) => setError(fbErr(e)));
  }, [projectId]);

  const deleteWorkType = useCallback((id: string) => {
    mutate((d) => {
      if (d.workTypes.some((w) => w.id === id && w.fixed)) return null; // 初期作業は削除不可
      if (d.entries.some((e) => e.workTypeId === id)) return null; // 計測済みは削除不可
      return { workTypes: d.workTypes.filter((w) => w.id !== id) };
    });
  }, [mutate]);

  const startTimer = useCallback((_pid: string, workTypeId: string) => {
    mutate((d) => {
      if (d.entries.some((e) => e.workTypeId === workTypeId && e.end == null)) return null; // 二重開始防止
      const entry: TimeEntry = { id: uid(), projectId, workTypeId, start: Date.now(), end: null };
      return { entries: [...d.entries, entry] };
    });
  }, [projectId, mutate]);

  const stopTimer = useCallback((entryId: string) => {
    mutate((d) => ({
      entries: d.entries.map((e) => (e.id === entryId && e.end == null ? { ...e, end: Date.now() } : e)),
    }));
  }, [mutate]);

  const updateEntry = useCallback((entryId: string, up: Partial<Pick<TimeEntry, 'start' | 'end'>>) => {
    mutate((d) => ({
      entries: d.entries.map((e) => (e.id === entryId ? { ...e, ...up, manual: true } : e)),
    }));
  }, [mutate]);

  const addManualEntry = useCallback((_pid: string, workTypeId: string, start: number, end: number) => {
    mutate((d) => ({
      entries: [...d.entries, { id: uid(), projectId, workTypeId, start, end, manual: true }],
    }));
  }, [projectId, mutate]);

  const deleteEntry = useCallback((entryId: string) => {
    mutate((d) => ({ entries: d.entries.filter((e) => e.id !== entryId) }));
  }, [mutate]);

  const addPlan = useCallback((_pid: string, month: string, title: string, workTypeId: string | null) => {
    if (!title.trim()) return;
    mutate((d) => {
      const plan: PlannedWork = { id: uid(), projectId, month, title: title.trim(), workTypeId, done: false };
      return { plans: [...d.plans, plan] };
    });
  }, [projectId, mutate]);

  const togglePlan = useCallback((id: string) => {
    mutate((d) => ({ plans: d.plans.map((p) => (p.id === id ? { ...p, done: !p.done } : p)) }));
  }, [mutate]);

  const deletePlan = useCallback((id: string) => {
    mutate((d) => ({ plans: d.plans.filter((p) => p.id !== id) }));
  }, [mutate]);

  const hasMeasurements = useCallback(
    (workTypeId: string) => !!dataRef.current?.entries.some((e) => e.workTypeId === workTypeId),
    [],
  );

  const store = data
    ? {
        projects: [{ id: projectId, name: data.name, createdAt: data.createdAt }],
        workTypes: data.workTypes,
        entries: data.entries,
        plans: data.plans,
      }
    : { projects: [], workTypes: [], entries: [], plans: [] };

  return {
    store,
    loading,
    exists,
    error,
    rates,
    addWorkType,
    setRate,
    deleteWorkType,
    startTimer,
    stopTimer,
    updateEntry,
    addManualEntry,
    deleteEntry,
    addPlan,
    togglePlan,
    deletePlan,
    hasMeasurements,
  };
}

/** 計測中セッションの経過表示のため、一定間隔で現在時刻を返す */
export function useNow(active: boolean, intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [active, intervalMs]);
  return now;
}
