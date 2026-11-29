/**
 * 세션 토큰 인증
 *
 * 로그인 성공 응답에 HMAC 서명 토큰(`sessionToken`)을 실어 보내고,
 * 이후 보호 경로는 `Authorization: Bearer <token>`으로 사용자를 식별한다.
 * 요청 본문·쿼리의 `userId`는 신뢰하지 않으며, 토큰 사용자와 다르면 거부한다.
 */

import crypto from 'node:crypto';
import type express from 'express';
import * as db from './db.js';

const TOKEN_VERSION = 'v1';
const TOKEN_TTL_MS = 14 * 24 * 60 * 60 * 1000;

let cachedSecret: Buffer | null = null;

function getSessionSecret(): Buffer {
    if (cachedSecret) return cachedSecret;
    const raw = process.env.SESSION_SECRET?.trim();
    if (raw && raw.length >= 32) {
        cachedSecret = Buffer.from(raw, 'utf8');
    } else if (process.env.NODE_ENV === 'production') {
        // 시크릿이 없으면 프로세스마다 임의 키 → 재시작 시 전원 재로그인. 서비스는 계속 동작한다.
        console.error('[AuthSession] SESSION_SECRET 미설정(또는 32자 미만) — 임시 키 사용. Railway Variables에 설정 필요.');
        cachedSecret = crypto.randomBytes(48);
    } else {
        cachedSecret = Buffer.from('sudam-dev-session-secret-not-for-production', 'utf8');
    }
    return cachedSecret;
}

function sign(payload: string): string {
    return crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
}

export function issueSessionToken(userId: string): string {
    const exp = Date.now() + TOKEN_TTL_MS;
    const payload = `${TOKEN_VERSION}.${Buffer.from(userId, 'utf8').toString('base64url')}.${exp}`;
    return `${payload}.${sign(payload)}`;
}

/** 유효하면 userId, 아니면 null */
export function verifySessionToken(token: string | null | undefined): string | null {
    if (!token) return null;
    const parts = token.split('.');
    if (parts.length !== 4 || parts[0] !== TOKEN_VERSION) return null;
    const payload = `${parts[0]}.${parts[1]}.${parts[2]}`;
    const expected = Buffer.from(sign(payload));
    const actual = Buffer.from(parts[3]!);
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
    const exp = Number(parts[2]);
    if (!Number.isFinite(exp) || exp < Date.now()) return null;
    try {
        const userId = Buffer.from(parts[1]!, 'base64url').toString('utf8');
        return userId || null;
    } catch {
        return null;
    }
}

export function extractBearerToken(req: express.Request): string | null {
    const header = req.headers.authorization;
    if (typeof header !== 'string') return null;
    const m = header.match(/^Bearer\s+(.+)$/i);
    return m ? m[1]!.trim() : null;
}

/** 세션 없이 접근 가능한 경로 (공개 조회, 로그인 절차, PG 통지, 자체 시크릿으로 보호되는 운영 경로) */
const PUBLIC_EXACT = new Set([
    '/api/health',
    '/api/users/brief',
    '/api/exchange/listings',
    '/api/exchange/currency-orders',
    '/api/payment/callback',
    '/api/payment/return',
    '/api/admin/emergency-restore-inventory-from-logs',
    '/api/admin/sentry-smoke',
]);
const PUBLIC_PREFIXES = ['/api/ranking/', '/api/e2e/'];
/** /api/auth/* 중 세션이 필요한 경로 */
const AUTH_ROUTES_REQUIRING_SESSION = new Set(['/api/auth/set-nickname']);
const ADMIN_API_PATHS = ['/admin/server-metrics', '/admin/reward-config', '/admin/users', '/admin/user/'];

function isPublicPath(req: express.Request): boolean {
    const p = req.path;
    if (PUBLIC_EXACT.has(p)) return true;
    if (PUBLIC_PREFIXES.some((prefix) => p.startsWith(prefix))) return true;
    if (p.startsWith('/api/auth/') && !AUTH_ROUTES_REQUIRING_SESSION.has(p)) return true;
    // 타인 프로필 공개 정보 (장비 표시용)
    if (req.method === 'GET' && /^\/api\/user\/[^/]+$/.test(p)) return true;
    return false;
}

function isProtectedPath(p: string): boolean {
    if (p.startsWith('/api/')) return true;
    return ADMIN_API_PATHS.some((prefix) => p === prefix || p.startsWith(prefix));
}

function isAdminPath(p: string): boolean {
    return p.startsWith('/api/admin/') || ADMIN_API_PATHS.some((prefix) => p === prefix || p.startsWith(prefix));
}

function sessionRequired(res: express.Response, message: string): void {
    res.status(401).json({ code: 'SESSION_REQUIRED', message });
}

/**
 * 보호 경로에서 세션 토큰을 검증하고 `req.body.userId`·`req.query.userId`를 토큰 사용자로 고정한다.
 * `/api/admin/*`은 관리자 계정만 통과한다.
 */
export function createSessionAuthMiddleware(): express.RequestHandler {
    return async (req, res, next) => {
        if (req.method === 'OPTIONS' || !isProtectedPath(req.path) || isPublicPath(req)) {
            next();
            return;
        }
        const authUserId = verifySessionToken(extractBearerToken(req));
        if (!authUserId) {
            sessionRequired(res, '로그인이 필요합니다. 다시 로그인해 주세요.');
            return;
        }

        const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : null;
        const claimed = [body?.userId, req.query.userId].filter(
            (v): v is string => typeof v === 'string' && v.trim() !== '',
        );
        if (claimed.some((v) => v.trim() !== authUserId)) {
            console.warn(`[AuthSession] userId mismatch on ${req.method} ${req.path} (session=${authUserId})`);
            res.status(403).json({ code: 'SESSION_USER_MISMATCH', message: '요청 사용자와 로그인 사용자가 다릅니다.' });
            return;
        }
        if (body && req.method !== 'GET') body.userId = authUserId;
        if ('userId' in req.query) (req.query as Record<string, unknown>).userId = authUserId;
        res.locals.authUserId = authUserId;

        if (isAdminPath(req.path)) {
            try {
                const user = await db.getUser(authUserId, { includeEquipment: false, includeInventory: false });
                if (!user?.isAdmin) {
                    res.status(403).json({ error: 'Forbidden: Admin access required' });
                    return;
                }
                // 관리자 경로는 기존 핸들러가 query.userId로 관리자 여부를 다시 확인한다
                (req.query as Record<string, unknown>).userId = authUserId;
            } catch (e) {
                console.error('[AuthSession] admin lookup failed:', e);
                res.status(503).json({ message: '잠시 후 다시 시도해 주세요.' });
                return;
            }
        }
        next();
    };
}

/** 로그인류 응답(`{ user: { id } }`)에 세션 토큰을 붙인다 */
export function createSessionIssueMiddleware(): express.RequestHandler {
    return (req, res, next) => {
        if (!req.path.startsWith('/api/auth/')) {
            next();
            return;
        }
        const originalJson = res.json.bind(res);
        res.json = ((data: unknown) => {
            const user = (data as { user?: { id?: unknown } } | null)?.user;
            if (res.statusCode < 400 && user && typeof user.id === 'string' && user.id) {
                return originalJson({ ...(data as object), sessionToken: issueSessionToken(user.id) });
            }
            return originalJson(data);
        }) as typeof res.json;
        next();
    };
}
