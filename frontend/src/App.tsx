import { BrowserRouter, Routes, Route, Link, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Dashboard from "./pages/Dashboard";
import RunDetail from "./pages/RunDetail";
import NewBenchmark from "./pages/NewBenchmark";
import Compare from "./pages/Compare";
import "./App.css";

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false } },
});

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppShell />
      </BrowserRouter>
    </QueryClientProvider>
  );
}

function AppShell() {
  const location = useLocation();
  const isDashboard = location.pathname === "/";

  return (
    <div className="app">
      <nav className="navbar">
        <Link to="/" className="nav-brand">llama-benchy UI</Link>
        <div className="nav-links">
          <Link to="/new">New Benchmark</Link>
          <Link to="/compare">Compare</Link>
        </div>
      </nav>
      <main className={`main-content ${isDashboard ? "main-content-dashboard" : ""}`}>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/runs/:id" element={<RunDetail />} />
          <Route path="/new" element={<NewBenchmark />} />
          <Route path="/compare" element={<Compare />} />
        </Routes>
      </main>
    </div>
  );
}
