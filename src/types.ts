// 工数管理システム — 型定義

export type WorkKind = 'design' | 'coding';

export interface Project {
  id: string;
  name: string;
  createdAt: number;
}

/**
 * 計測対象の作業（デザイナー（鈴木）/ デザイナー（筒井）/ コーディングA / B / …）。
 * 単価はここには持たない。rates/{projectId}（オーナーだけが読み書きできる）に別保存する。
 */
export interface WorkType {
  id: string;
  projectId: string;
  name: string;
  kind: WorkKind;
  /** 外注の作業（コーディング以外で単価を設定するもの。例：デザイナー（筒井）） */
  costed?: boolean;
  /** 担当者のメール。計測できるのは担当者本人だけ。単価も本人とオーナーだけが見られる */
  assignee?: string;
  /** 初期作業（デザイン / A / B）。削除不可 */
  fixed?: boolean;
}

/** 1回の作業セッション（開始〜停止）。end=null は計測中＝現在作業中。 */
export interface TimeEntry {
  id: string;
  projectId: string;
  workTypeId: string;
  start: number;
  end: number | null;
  manual?: boolean;
}

/** 月ごとの作業予定。done=完了。 */
export interface PlannedWork {
  id: string;
  projectId: string;
  month: string; // 'YYYY-MM'
  title: string;
  workTypeId: string | null;
  done: boolean;
}

export interface Store {
  projects: Project[];
  workTypes: WorkType[];
  entries: TimeEntry[];
  plans: PlannedWork[];
}
