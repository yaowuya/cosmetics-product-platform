import { withQuery, type Page } from '../../shared/contracts.ts';
import { request } from './session.ts';

export interface VisitorAccount { id: string; login: string; enabled: boolean }
export interface IssuedVisitor extends VisitorAccount { password: string }
export type PasswordChoice = { password_mode: 'generate' } | { password_mode: 'manual'; password: string };

const path = '/api/admin/visitor-accounts';
export const VISITOR_PAGE_SIZE = 20;

/** Use the existing manager session and write protection for access account operations. */
export const visitorAccounts = {
  list: (page: number) => request<Page<VisitorAccount>>(withQuery(path, { page, page_size: VISITOR_PAGE_SIZE })),
  create: (login: string, choice: PasswordChoice) => request<IssuedVisitor>(path, 'POST', { login, ...choice }),
  setEnabled: (id: string, enabled: boolean) => request<VisitorAccount>(`${path}/${id}`, 'PATCH', { enabled }),
  reset: (id: string, choice: PasswordChoice) => request<IssuedVisitor>(`${path}/${id}/reset-password`, 'POST', choice),
};
