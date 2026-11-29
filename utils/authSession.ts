/**
 * 세션 토큰 (클라이언트)
 *
 * 서버가 로그인 응답에 실어 주는 `sessionToken`을 sessionStorage에 보관하고,
 * 우리 API로 가는 모든 fetch에 `Authorization: Bearer`로 붙인다.
 * 서버가 SESSION_REQUIRED(401)를 돌려주면 로컬 세션을 지우고 로그인 화면으로 보낸다.
 */

import { API_BASE_URL } from './apiConfig.js';

const STORAGE_KEY = 'sudamSessionToken';

export function getSessionToken(): string | null {
    try {
        return sessionStorage.getItem(STORAGE_KEY);
    } catch {
        return null;
    }
}

export function setSessionToken(token: string): void {
    try {
        sessionStorage.setItem(STORAGE_KEY, token);
    } catch {
        // ignore
    }
}

export function clearSessionToken(): void {
    try {
        sessionStorage.removeItem(STORAGE_KEY);
    } catch {
        // ignore
    }
}

function resolveRequestUrl(input: RequestInfo | URL): URL | null {
    try {
        const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        return new URL(raw, window.location.href);
    } catch {
        return null;
    }
}

function isOwnApiRequest(url: URL): boolean {
    if (!/^\/(api|admin)\//.test(url.pathname)) return false;
    if (url.origin === window.location.origin) return true;
    if (!API_BASE_URL) return false;
    try {
        return url.origin === new URL(API_BASE_URL, window.location.href).origin;
    } catch {
        return false;
    }
}

let redirectingToLogin = false;

function handleSessionExpired(): void {
    if (redirectingToLogin) return;
    redirectingToLogin = true;
    clearSessionToken();
    try {
        sessionStorage.removeItem('currentUser');
    } catch {
        // ignore
    }
    window.location.hash = '#/login';
    window.location.reload();
}

/** 앱 시작 시 1회: fetch에 세션 토큰 부착·발급 토큰 저장·만료 처리 */
export function installSessionFetch(): void {
    if (typeof window === 'undefined' || (window as any).__sudamSessionFetchInstalled) return;
    (window as any).__sudamSessionFetchInstalled = true;
    const originalFetch = window.fetch.bind(window);

    window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = resolveRequestUrl(input);
        if (!url || !isOwnApiRequest(url)) return originalFetch(input, init);

        const token = getSessionToken();
        let nextInit = init;
        if (token) {
            const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
            if (!headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
            nextInit = { ...init, headers };
        }

        const res = await originalFetch(input, nextInit);

        if (url.pathname.startsWith('/api/auth/') && res.ok) {
            // 호출부가 응답을 받자마자 다음 요청을 보내므로, 토큰을 먼저 저장한 뒤 넘긴다
            try {
                const data = (await res.clone().json()) as { sessionToken?: unknown };
                if (typeof data?.sessionToken === 'string') setSessionToken(data.sessionToken);
            } catch {
                // JSON 아님
            }
        } else if (res.status === 401 && (token !== null || sessionStorageHasUser())) {
            // 토큰 만료·위조, 또는 배포 이전 로그인 세션(토큰 없음) → 재로그인
            res.clone()
                .json()
                .then((data: { code?: unknown }) => {
                    if (data?.code === 'SESSION_REQUIRED') handleSessionExpired();
                })
                .catch(() => {});
        }
        return res;
    };
}

function sessionStorageHasUser(): boolean {
    try {
        return !!sessionStorage.getItem('currentUser');
    } catch {
        return false;
    }
}
