import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { initTheme, Spinner, ToastProvider } from './components/ui';
import { api } from './lib/api';
import { AdminMe } from './lib/types';
import Admin from './pages/Admin';
import AdminLogin from './pages/AdminLogin';
import AdminSetup from './pages/AdminSetup';
import DealerAuth from './pages/DealerAuth';
import DealerHome from './pages/DealerHome';
import Offer from './pages/Offer';
import './styles.css';

/** Decides between the dealer panel, first-login password step and the login page. */
function DealerGate() {
  const [me, setMe] = useState<{ voen: string; mustChangePassword: boolean } | null | undefined>(undefined);
  useEffect(() => { api.get<{ voen: string; mustChangePassword: boolean }>('/auth/me').then(setMe).catch(() => setMe(null)); }, []);
  if (me === undefined) return <Spinner />;
  if (me === null) return <Navigate to="/login" replace />;
  if (me.mustChangePassword) return <DealerAuth initial="setpw" />;
  return <DealerHome voen={me.voen} />;
}

function AdminGate() {
  const [me, setMe] = useState<AdminMe | null | undefined>(undefined);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    api.get<AdminMe>('/admin/auth/me').then(setMe).catch((e) => { if (e.status === 403) setBlocked(true); setMe(null); });
  }, []);
  if (me === undefined) return <Spinner />;
  if (blocked) return <div className="auth pad"><div className="acard"><h1>Giriş məhdudlaşdırılıb</h1><p className="hint" style={{ fontSize: 15 }}>Admin paneli yalnız Group Motors daxili şəbəkəsindən açılır.</p></div></div>;
  if (me === null) return <Navigate to="/admin/login" replace />;
  return <Admin me={me} />;
}

initTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<DealerGate />} />
          <Route path="/login" element={<DealerAuth />} />
          <Route path="/offer/:carId" element={<Offer />} />
          <Route path="/admin/login" element={<AdminLogin />} />
          <Route path="/admin/setup" element={<AdminSetup />} />
          <Route path="/admin" element={<AdminGate />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  </StrictMode>,
);
