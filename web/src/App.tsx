import { Route, Routes, useLocation } from 'react-router-dom';
import Layout from './components/Layout';
import ProjectGate from './components/ProjectGate';
import Dashboard from './pages/Dashboard';
import NewProject from './pages/NewProject';
import AnalyzerIndex from './pages/AnalyzerIndex';
import VideoAnalyzer from './pages/VideoAnalyzer';
import History from './pages/History';
import Placeholder from './pages/Placeholder';
import FrameExplorer from './pages/FrameExplorer';
import SceneAnalyzer from './pages/SceneAnalyzer';
import Storyboard from './pages/Storyboard';
import PromptGenerator from './pages/PromptGenerator';
import PromptImprover from './pages/PromptImprover';
import RecreationChecker from './pages/RecreationChecker';
import ExportCenter from './pages/ExportCenter';
import TimelineEditor from './pages/TimelineEditor';
import AudioAnalyzer from './pages/AudioAnalyzer';
import Settings from './pages/Settings';
import { CharacterLibrary, ObjectLibrary } from './pages/EntityLibrary';
import Login from './pages/Login';
import { useAuth } from './auth';
import { Skeleton, ErrorState } from './components/ui';
import { NAV } from './nav';

/** หน้าที่พัฒนาแล้วในแต่ละ project-scoped route (suffix -> component) */
const SCOPED: Record<string, () => JSX.Element> = {
  frames: FrameExplorer,
  scenes: SceneAnalyzer,
  storyboard: Storyboard,
  audio: AudioAnalyzer,
  characters: CharacterLibrary,
  objects: ObjectLibrary,
  prompts: PromptGenerator,
  improver: PromptImprover,
  checker: RecreationChecker,
  export: ExportCenter,
  timeline: TimelineEditor,
};

function ScopedPlaceholder() {
  const suffix = useLocation().pathname.split('/')[3] ?? '';
  const item = NAV.find((n) => n.scoped === suffix);
  return <Placeholder item={item} />;
}

export default function App() {
  const { loading, error, authRequired, user } = useAuth();
  if (loading) return <div className="p-6"><Skeleton className="h-10 w-48" /></div>;
  if (error) return <div className="p-6"><ErrorState message={error} onRetry={() => window.location.reload()} /></div>;
  if (authRequired && !user) return <Login />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="new" element={<NewProject />} />
        <Route path="analyzer" element={<AnalyzerIndex />} />
        <Route path="projects/:id/analyzer" element={<VideoAnalyzer />} />
        <Route path="history" element={<History />} />
        {NAV.filter((n) => n.scoped).map((n) => {
          const Page = SCOPED[n.scoped!];
          return [
            <Route key={n.to} path={n.to.slice(1)} element={<ProjectGate suffix={n.scoped!} title={n.label} />} />,
            <Route key={n.to + 'p'} path={`projects/:id/${n.scoped}`} element={Page ? <Page /> : <ScopedPlaceholder />} />,
          ];
        })}
        <Route path="settings" element={<Settings />} />
        {NAV.filter((n) => n.phase && !n.scoped).map((n) => (
          <Route key={n.to} path={n.to.slice(1)} element={<Placeholder item={n} />} />
        ))}
        <Route path="*" element={<Placeholder />} />
      </Route>
    </Routes>
  );
}
