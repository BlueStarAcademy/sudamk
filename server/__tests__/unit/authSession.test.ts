import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('../../db.js', () => ({
    getUser: vi.fn(async (id: string) => (id === 'admin-1' ? { id, isAdmin: true } : { id, isAdmin: false })),
}));

import {
    issueSessionToken,
    verifySessionToken,
    createSessionAuthMiddleware,
    createSessionIssueMiddleware,
} from '../../authSession.js';

function buildApp() {
    const app = express();
    app.use(express.json());
    app.use(createSessionIssueMiddleware());
    app.use(createSessionAuthMiddleware());
    app.post('/api/auth/login', (_req, res) => res.json({ user: { id: 'user-1' } }));
    app.post('/api/auth/login-fail', (_req, res) => res.status(401).json({ user: { id: 'user-1' } }));
    app.post('/api/action', (req, res) => res.json({ actor: req.body.userId }));
    app.get('/api/payment/orders/o1/status', (req, res) => res.json({ actor: req.query.userId }));
    app.get('/api/ranking/strategic', (_req, res) => res.json({ ok: true }));
    app.get('/api/user/someone', (_req, res) => res.json({ ok: true }));
    app.post('/api/payment/callback', (_req, res) => res.json({ ok: true }));
    app.post('/api/admin/recover-bot-scores', (_req, res) => res.json({ ok: true }));
    app.get('/admin/server-metrics', (req, res) => res.json({ actor: req.query.userId }));
    return app;
}

describe('session token', () => {
    it('round-trips a userId', () => {
        expect(verifySessionToken(issueSessionToken('user-1'))).toBe('user-1');
    });

    it('rejects a tampered token', () => {
        const token = issueSessionToken('user-1');
        const parts = token.split('.');
        parts[1] = Buffer.from('admin-1', 'utf8').toString('base64url');
        expect(verifySessionToken(parts.join('.'))).toBeNull();
        expect(verifySessionToken('garbage')).toBeNull();
        expect(verifySessionToken(undefined)).toBeNull();
    });

    it('rejects an expired token', () => {
        vi.useFakeTimers();
        const token = issueSessionToken('user-1');
        vi.setSystemTime(Date.now() + 15 * 24 * 60 * 60 * 1000);
        expect(verifySessionToken(token)).toBeNull();
        vi.useRealTimers();
    });
});

describe('session middleware', () => {
    let app: express.Express;
    beforeEach(() => {
        app = buildApp();
    });

    it('issues a token on successful auth responses only', async () => {
        const ok = await request(app).post('/api/auth/login').send({});
        expect(verifySessionToken(ok.body.sessionToken)).toBe('user-1');
        const fail = await request(app).post('/api/auth/login-fail').send({});
        expect(fail.body.sessionToken).toBeUndefined();
    });

    it('rejects /api/action without a session even when userId is supplied', async () => {
        const res = await request(app).post('/api/action').send({ userId: 'user-1', type: 'X' });
        expect(res.status).toBe(401);
        expect(res.body.code).toBe('SESSION_REQUIRED');
    });

    it('rejects impersonation: body userId differs from session user', async () => {
        const res = await request(app)
            .post('/api/action')
            .set('Authorization', `Bearer ${issueSessionToken('user-1')}`)
            .send({ userId: 'admin-1', type: 'X' });
        expect(res.status).toBe(403);
    });

    it('binds the session user into body and query', async () => {
        const token = issueSessionToken('user-1');
        const a = await request(app).post('/api/action').set('Authorization', `Bearer ${token}`).send({ type: 'X' });
        expect(a.body.actor).toBe('user-1');
        const q = await request(app)
            .get('/api/payment/orders/o1/status?userId=user-1')
            .set('Authorization', `Bearer ${token}`);
        expect(q.body.actor).toBe('user-1');
    });

    it('leaves public routes open', async () => {
        expect((await request(app).get('/api/ranking/strategic')).status).toBe(200);
        expect((await request(app).get('/api/user/someone')).status).toBe(200);
        expect((await request(app).post('/api/payment/callback').send({})).status).toBe(200);
    });

    it('requires an admin session on admin routes', async () => {
        expect((await request(app).post('/api/admin/recover-bot-scores')).status).toBe(401);
        const userRes = await request(app)
            .post('/api/admin/recover-bot-scores')
            .set('Authorization', `Bearer ${issueSessionToken('user-1')}`);
        expect(userRes.status).toBe(403);
        const adminRes = await request(app)
            .post('/api/admin/recover-bot-scores')
            .set('Authorization', `Bearer ${issueSessionToken('admin-1')}`);
        expect(adminRes.status).toBe(200);
        // userId만 넣은 관리자 메트릭 요청은 거부
        expect((await request(app).get('/admin/server-metrics?userId=admin-1')).status).toBe(401);
        const metrics = await request(app)
            .get('/admin/server-metrics')
            .set('Authorization', `Bearer ${issueSessionToken('admin-1')}`);
        expect(metrics.body.actor).toBe('admin-1');
    });
});
