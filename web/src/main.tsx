import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import './styles.css';
import { Login } from './pages/Login';
import { Home } from './pages/Home';
import { CreatorReview } from './pages/CreatorReview';
import { NoTokenPage, ReviewerPage } from './pages/Reviewer';
import { Settings } from './pages/Settings';
import { ToastHost } from './components/ui';

import { useLang } from './i18n';

/** Re-renders everything when the interface language changes. */
function App() {
  useLang();
  return (
  <BrowserRouter>
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/" element={<Home />} />
      <Route path="/reviews/:id" element={<CreatorReview />} />
      <Route path="/settings" element={<Settings />} />
      <Route path="/r/:token" element={<ReviewerPage />} />
      <Route path="/r" element={<NoTokenPage />} />
    </Routes>
    <ToastHost />
  </BrowserRouter>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
