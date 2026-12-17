// 管理画面のログイン（Firebase Authentication / メール＋パスワード）
// 書き込み可否の本当の制御は firestore.rules の許可リスト。ここは画面表示の判定用。
// ※ メンバーを増やすときは、この配列と firestore.rules の両方に追加する。

import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth } from './firebase';

/** 管理画面のメンバー。作業種の担当者（assignee）にもこのメールを使う */
export const MEMBERS: { email: string; label: string }[] = [
  { email: 'suzuki@growup-do.com', label: '鈴木' }, // オーナー
  { email: 'iiken0126@gmail.com', label: 'コーダー' },
  { email: 'tsutsui@macskaweb.com', label: '筒井' },
];

export const ADMIN_EMAILS: string[] = MEMBERS.map((m) => m.email);

export const memberLabel = (email?: string): string => MEMBERS.find((m) => m.email === email)?.label ?? '未設定';

/** 単価・外注原価を見られるのはオーナーだけ（firestore.rules の isOwner と揃える） */
export const OWNER_EMAIL = 'suzuki@growup-do.com';

export const isOwner = (u: User | null | undefined): boolean => u?.email?.toLowerCase() === OWNER_EMAIL;

export const isAdmin = (u: User | null): boolean =>
  !!u?.email && ADMIN_EMAILS.includes(u.email.toLowerCase());

/** ログイン状態。undefined=確認中 */
export function useAuthUser(): User | null | undefined {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  useEffect(() => onAuthStateChanged(auth, setUser), []);
  return user;
}
