import { HashRouter, Routes, Route } from 'react-router-dom';
import Header from './components/Header';
import Footer from './components/Footer';
import Gallery from './components/Gallery';
import CreateMemorial from './components/CreateMemorial';
import MemorialPage from './components/MemorialPage';
import MyMemorials from './components/MyMemorials';
import InfoPage from './components/InfoPage';
import ErrorBoundary from './components/ErrorBoundary';
import ScrollToTop from './components/ScrollToTop';

export default function App() {
  return (
    <HashRouter>
      <ScrollToTop />
      <div className="bg-background text-on-surface font-body-md antialiased min-h-screen flex flex-col overflow-x-clip">
        <Header />
        <main className="flex-grow">
          <ErrorBoundary>
            <Routes>
              <Route path="/" element={<Gallery />} />
              <Route path="/create" element={<CreateMemorial />} />
              <Route path="/memorial/:id" element={<MemorialPage />} />
              <Route path="/my" element={<MyMemorials />} />
              <Route path="/privacy" element={<InfoPage section="privacy" />} />
              <Route path="/terms" element={<InfoPage section="terms" />} />
              <Route path="/support" element={<InfoPage section="support" />} />
              <Route path="/faq" element={<InfoPage section="faq" />} />
            </Routes>
          </ErrorBoundary>
        </main>
        <Footer />
      </div>
    </HashRouter>
  );
}
