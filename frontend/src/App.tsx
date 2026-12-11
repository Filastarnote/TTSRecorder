import { Link, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { EmptyState } from './components/EmptyState';
import { IconSearch } from './components/icons';
import { LibraryPage } from './pages/LibraryPage';
import { UploadPage } from './pages/UploadPage';
import { DictationPage } from './pages/DictationPage';
import { LiveSessionPage } from './pages/LiveSessionPage';
import { TranscriptPage } from './pages/TranscriptPage';
import { AnalysisPage } from './pages/AnalysisPage';
import { SystemPage } from './pages/SystemPage';

function NotFoundPage() {
  return (
    <EmptyState
      icon={<IconSearch width={24} height={24} />}
      title="Страница не найдена"
      description="Возможно, ссылка устарела или в адресе есть ошибка."
      actions={
        <Link className="btn btn-primary" to="/">
          Перейти в библиотеку
        </Link>
      }
    />
  );
}

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<LibraryPage />} />
        <Route path="upload" element={<UploadPage />} />
        <Route path="dictation" element={<DictationPage />} />
        <Route path="live" element={<LiveSessionPage />} />
        <Route path="transcript/:id" element={<TranscriptPage />} />
        <Route path="analysis/:id" element={<AnalysisPage />} />
        <Route path="system" element={<SystemPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
