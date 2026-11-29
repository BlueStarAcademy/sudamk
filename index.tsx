
import React from 'react';
import ReactDOM from 'react-dom/client';
import './shared/i18n/config.js';
import App from './App.js';
import './index.css';
import { tryReloadOnceForStaleBuild } from './utils/chunkReloadRecovery.js';
import { startShippedBuildVersionWatcher } from './utils/shippedBuildVersionWatcher.js';
import { tryRedirectToSystemBrowser } from './utils/inAppBrowserEscape.js';
import { exposePerfBaselineOnWindow } from './utils/perfBaseline.js';
import { installSessionFetch } from './utils/authSession.js';

// 서버 API 호출에 세션 토큰 부착 (앱 코드의 첫 fetch보다 먼저)
installSessionFetch();

// 배포 직후 오래된 탭: 서버 build-version 과 불일치 시 전체 새로고침(근본) + 청크 실패 시 1회 복구(보조)
if (typeof window !== 'undefined') {
    exposePerfBaselineOnWindow();
    tryRedirectToSystemBrowser();
    startShippedBuildVersionWatcher();
    window.addEventListener(
        'vite:preloadError',
        (event: Event) => {
            const detail = (event as CustomEvent<unknown>).detail;
            if (tryReloadOnceForStaleBuild(detail)) {
                event.preventDefault();
            }
        },
        { passive: false },
    );
    window.addEventListener('unhandledrejection', (ev: PromiseRejectionEvent) => {
        if (tryReloadOnceForStaleBuild(ev.reason)) {
            ev.preventDefault();
        }
    });
}

// OAuth 콜백 경로를 해시 라우트로 변환 (카카오/구글 등 소셜 로그인)
// 카카오가 /auth/kakao/callback?code=xxx 로 리다이렉트하지만 앱은 해시 라우팅 사용
if (window.location.pathname.startsWith('/auth/')) {
    const hashRoute = `#/${window.location.pathname.slice(1)}${window.location.search}`;
    window.history.replaceState(null, '', '/' + hashRoute);
}

// Register Service Worker for PWA (프로덕션 환경에서만)
// 일시적으로 Service Worker 비활성화 (백엔드 API 연결 문제 해결을 위해)
if ('serviceWorker' in navigator) {
  // 개발 환경에서는 Service Worker 비활성화 (HMR과 충돌 방지)
  const isDevelopment = import.meta.env.DEV || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  
  // Service Worker 일시 비활성화 (백엔드 API 연결 문제 해결을 위해)
  const DISABLE_SERVICE_WORKER = true; // true로 설정하면 Service Worker 비활성화
  
  if (!isDevelopment && !DISABLE_SERVICE_WORKER) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js')
        .then((registration) => {
          console.log('[Service Worker] Registration successful:', registration.scope);
          
          // Service Worker 업데이트 감지 및 즉시 활성화
          registration.addEventListener('updatefound', () => {
            const newWorker = registration.installing;
            if (newWorker) {
              newWorker.addEventListener('statechange', () => {
                if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                  // 새 버전이 설치되었을 때 즉시 활성화
                  newWorker.postMessage({ type: 'SKIP_WAITING' });
                  // 페이지 새로고침으로 새 버전 적용
                  window.location.reload();
                }
              });
            }
          });
          
          // 주기적으로 업데이트 확인
          setInterval(() => {
            registration.update();
          }, 60000); // 1분마다 업데이트 확인
        })
        .catch((error) => {
          console.log('[Service Worker] Registration failed:', error);
        });
    });
  } else {
    // 개발 환경 또는 Service Worker 비활성화 시 기존 Service Worker 제거
    navigator.serviceWorker.getRegistrations().then((registrations) => {
      registrations.forEach((registration) => {
        registration.unregister().then(() => {
          console.log('[Service Worker] Unregistered');
        });
      });
    });
  }
  
  // Service Worker 비활성화 시에도 기존 Service Worker 제거
  if (typeof DISABLE_SERVICE_WORKER !== 'undefined' && DISABLE_SERVICE_WORKER) {
    navigator.serviceWorker.getRegistrations().then((registrations) => {
      registrations.forEach((registration) => {
        registration.unregister().then(() => {
          console.log('[Service Worker] Disabled and unregistered');
        });
      });
    });
  }
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);