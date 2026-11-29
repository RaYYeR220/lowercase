import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import './styles/tokens.css';
import './styles/app.css';
import { Landing } from './routes/Landing';
import { JoinPage, PrivacyPage, SeatPage, StartPage } from './routes/Pages';
import { AppShell } from './app/AppShell';

const EvalPage = lazy(() => import('./eval/EvalPage'));

const router = createBrowserRouter([
  { path: '/', element: <Landing /> },
  { path: '/app', element: <AppShell /> },
  { path: '/start', element: <StartPage /> },
  { path: '/join/:code', element: <JoinPage /> },
  { path: '/seat/:code', element: <SeatPage /> },
  { path: '/privacy', element: <PrivacyPage /> },
  {
    path: '/eval',
    element: (
      <Suspense fallback={<main className="page">Loading…</main>}>
        <EvalPage />
      </Suspense>
    ),
  },
  { path: '*', element: <Landing /> },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
